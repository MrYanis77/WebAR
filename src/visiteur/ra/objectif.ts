// Choix de l'objectif de la caméra arrière : l'objectif principal (grand-angle « 1× »), celui de
// l'appareil photo du téléphone, au format 4:3 du capteur (tout son champ).
//  - Android : le navigateur ouvre parfois un objectif secondaire (« camera 4, facing back ») : image
//    zoomée, et suivi SLAM qui décroche (le moteur calcule la perspective pour l'objectif principal).
//  - iPhone : le moteur 8th Wall cherche l'objectif nommé « Back Camera » (en anglais) ; sur un iPhone
//    réglé dans une autre langue (« Caméra arrière »), il prend le 2e appareil de la liste, qui peut être
//    l'ultra grand-angle ou le téléobjectif. Il accepte aussi un flux 16:9, qui rogne les côtés en portrait.
// Module léger (sans Three.js) : utilisé par le moteur de RA, la caméra de repli et le scanner.

let choix: Promise<string | null> | null = null

const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** Numéro de l'objectif dans un libellé Android (« camera2 0, facing back », « camera 4, facing back »). */
function numero(libelle: string): number | null {
  const m = /camera2?\s*(\d+)/i.exec(libelle)
  return m ? Number(m[1]) : null
}

/** Caméra arrière d'après son libellé (Android : anglais ; iPhone : langue du téléphone). */
const ARRIERE = /facing back|back|rear|environment|arri[eè]re|r[üu]ck|trasera|posteriore|traseira|achter/i
/** Objectifs secondaires ou virtuels d'iPhone (ultra grand-angle, téléobjectif, double, triple, LiDAR…). */
const SECONDAIRE = /ultra|t[ée]l[ée]|dual|double|triple|dopp|doble|lidar|depth|profondeur|tiefe/i

/** Objectif principal parmi les caméras arrière, ou null s'il n'y a rien à choisir. */
function principal(appareils: MediaDeviceInfo[]): string | null {
  const dos = appareils.filter((d) => d.kind === 'videoinput' && d.label && ARRIERE.test(d.label))
  if (dos.length < 2) return null // un seul objectif arrière : le choix du navigateur convient
  if (ios()) {
    // iPhone : le grand-angle est l'objectif arrière sans qualificatif (« Caméra arrière », « Back Camera »).
    const simples = dos.filter((d) => !SECONDAIRE.test(d.label)).sort((a, b) => a.label.length - b.label.length)
    return simples[0]?.deviceId ?? null
  }
  // Android : l'objectif principal arrière est le premier (camera 0).
  const numerotes = dos
    .map((d) => ({ d, n: numero(d.label) }))
    .filter((x): x is { d: MediaDeviceInfo; n: number } => x.n !== null)
    .sort((a, b) => a.n - b.n)
  return numerotes[0]?.d.deviceId ?? null
}

/**
 * Identifiant de l'objectif principal arrière, ou null si le choix du navigateur convient. Les libellés
 * ne sont lisibles qu'une fois la caméra autorisée : sinon, l'autorisation est demandée une fois ici.
 */
export function objectifPrincipal(): Promise<string | null> {
  choix ??= (async () => {
    const md = navigator.mediaDevices
    if (!md?.enumerateDevices || !md.getUserMedia) return null
    let appareils = await md.enumerateDevices()
    if (!appareils.some((d) => d.kind === 'videoinput' && d.label)) {
      const flux = await md.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      flux.getTracks().forEach((t) => t.stop())
      appareils = await md.enumerateDevices()
    }
    return principal(appareils)
  })().catch(() => {
    choix = null // nouvel essai à la prochaine ouverture (autorisation refusée puis accordée…)
    return null
  })
  return choix
}

/** La contrainte demande la caméra arrière (« environment », sous toutes ses formes). */
function demandeArriere(facingMode: unknown): boolean {
  return JSON.stringify(facingMode ?? '').includes('environment')
}

/**
 * Le moteur 8th Wall ouvre lui-même la caméra : ses demandes de caméra arrière sont redirigées vers
 * l'objectif principal (s'il est connu) et au format 4:3 du capteur, avec les mêmes résolutions. Si la
 * demande échoue, elle est rejouée telle quelle. Renvoie la fonction qui rétablit le comportement normal.
 */
export function imposerObjectif(deviceId: string | null): () => void {
  const md = navigator.mediaDevices
  const original = md.getUserMedia
  const appeler = (c?: MediaStreamConstraints) => original.call(md, c)
  md.getUserMedia = (c?: MediaStreamConstraints) => {
    const video = c?.video
    if (!video || typeof video !== 'object' || !demandeArriere(video.facingMode)) return appeler(c)
    const corrige: MediaTrackConstraints = { ...video, aspectRatio: { ideal: 4 / 3 } }
    if (deviceId) {
      delete corrige.facingMode
      corrige.deviceId = { exact: deviceId }
    }
    // Résolution exacte refusée par cet objectif : même objectif, résolution la plus proche ; en dernier
    // recours, la demande d'origine.
    const souple: MediaTrackConstraints = { ...corrige }
    for (const cle of ['width', 'height'] as const) {
      const v = souple[cle]
      if (v && typeof v === 'object' && 'exact' in v) souple[cle] = { ideal: v.exact }
    }
    return appeler({ ...c, video: corrige })
      .catch(() => appeler({ ...c, video: souple }))
      .catch(() => appeler(c))
  }
  return () => {
    md.getUserMedia = original
  }
}
