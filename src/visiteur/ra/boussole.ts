// Capteurs de mouvement et boussole du téléphone. Module séparé du moteur de RA : le scanner s'en sert
// sans charger Three.js ni le moteur 8th Wall. Tout est calculé dans le téléphone, rien n'est envoyé.

type EvenementPermission = { requestPermission?: () => Promise<'granted' | 'denied'> }

/**
 * Sur iPhone, les capteurs de mouvement (utilisés par le SLAM) et la boussole exigent une autorisation
 * demandée pendant un geste du visiteur (DeviceOrientationEvent.requestPermission) : à appeler
 * directement dans le clic de « Autoriser et commencer ». Ailleurs, rien n'est demandé.
 */
export function demanderCapteursMouvement(): Promise<boolean> {
  const demandes = [window.DeviceMotionEvent, window.DeviceOrientationEvent]
    .map((e) => (e as unknown as EvenementPermission | undefined)?.requestPermission)
    .filter((f): f is NonNullable<typeof f> => typeof f === 'function')
  if (!demandes.length) return Promise.resolve(true)
  return Promise.all(demandes.map((f) => f().catch(() => 'denied' as const))).then((r) => r.every((x) => x === 'granted'))
}

/**
 * Déclinaison magnétique à Montbéliard (degrés, positive vers l'est) : écart entre le nord de la boussole
 * (nord magnétique) et le nord géographique des cartes et du GPS. Modèle WMM-2025 (NOAA) pour 47,51° N,
 * 6,80° E : +3,26° fin 2026, +0,13° par an ; l'écart est inférieur à 0,2° sur toute l'agglomération.
 * Sans cette correction, toute la scène tournait de 3° : 3 m de décalage pour un spectacle à 60 m.
 */
const DECLINAISON_REF = { deg: 3.26, annee: 2026.91, variationParAn: 0.13 }

export function declinaisonMagnetique(date = new Date()): number {
  const annee = date.getFullYear() + date.getMonth() / 12
  return DECLINAISON_REF.deg + (annee - DECLINAISON_REF.annee) * DECLINAISON_REF.variationParAn
}

/** Cap magnétique (boussole) converti en cap géographique (nord des cartes), entre 0 et 360°. */
export function capVrai(capMagnetiqueDeg: number): number {
  return (((capMagnetiqueDeg + declinaisonMagnetique()) % 360) + 360) % 360
}

/** Précision et instant d'une mesure de la boussole. */
export interface DetailsCap {
  /** Précision annoncée par le téléphone (degrés) ; null si inconnue (Android) ou invalide. */
  precisionDeg: number | null
  /** Instant de la mesure (horloge de performance.now()) : associée à la pose de la caméra au même instant. */
  instant: number
}

/** iPhone : boussole à calibrer (précision négative) ; mesure gardée avec cette précision très faible. */
const PRECISION_BOUSSOLE_A_CALIBRER_DEG = 45

/** Instant d'un événement, sur l'horloge de performance.now() (certains navigateurs anciens donnent l'heure). */
function instantEvenement(e: Event): number {
  const maintenant = performance.now()
  return e.timeStamp > 0 && Math.abs(e.timeStamp - maintenant) < 5000 ? e.timeStamp : maintenant
}

/**
 * Suit le cap géographique de la caméra arrière en degrés (0 = nord, 90 = est) sur la boussole du
 * téléphone. iPhone : webkitCompassHeading (et sa précision, webkitCompassAccuracy). Android : orientation
 * absolue (alpha, bêta, gamma) convertie en direction de l'axe de la caméra. La déclinaison magnétique est
 * corrigée. Renvoie la fonction qui arrête le suivi.
 */
export function suivreCap(surCap: (capDeg: number, details: DetailsCap) => void): () => void {
  const ecouter = (e: DeviceOrientationEvent) => {
    const evt = e as DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number }
    const ios = evt.webkitCompassHeading
    if (typeof ios === 'number' && !Number.isNaN(ios)) {
      // Précision négative : boussole à calibrer (mesure gardée, mais de très faible poids).
      const a = evt.webkitCompassAccuracy
      const precision = typeof a === 'number' ? (a >= 0 ? a : PRECISION_BOUSSOLE_A_CALIBRER_DEG) : null
      return surCap(capVrai(ios), { precisionDeg: precision, instant: instantEvenement(e) })
    }
    if (!e.absolute || e.alpha === null || e.beta === null || e.gamma === null) return
    surCap(capVrai(capCamera(e.alpha, e.beta, e.gamma)), { precisionDeg: null, instant: instantEvenement(e) })
  }
  window.addEventListener('deviceorientationabsolute', ecouter as EventListener)
  window.addEventListener('deviceorientation', ecouter)
  return () => {
    window.removeEventListener('deviceorientationabsolute', ecouter as EventListener)
    window.removeEventListener('deviceorientation', ecouter)
  }
}

/**
 * Suit le cap géographique (0 = nord, déclinaison corrigée) et l'inclinaison (degrés, 0 = horizon, positif vers le ciel) de la caméra arrière.
 * Sert à accrocher un modèle à son point GPS sans moteur de RA (rotation seule, sans SLAM).
 */
export function suivreOrientation(surOrientation: (o: { cap: number; inclinaison: number }) => void): () => void {
  const ecouter = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return
    const ios = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading
    let cap: number
    if (typeof ios === 'number' && !Number.isNaN(ios)) cap = ios
    else if (e.absolute && e.alpha !== null) cap = capCamera(e.alpha, e.beta, e.gamma)
    else return
    surOrientation({ cap: capVrai(cap), inclinaison: inclinaisonCamera(e.beta, e.gamma) })
  }
  window.addEventListener('deviceorientationabsolute', ecouter as EventListener)
  window.addEventListener('deviceorientation', ecouter)
  return () => {
    window.removeEventListener('deviceorientationabsolute', ecouter as EventListener)
    window.removeEventListener('deviceorientation', ecouter)
  }
}

/** Inclinaison de l'axe arrière du téléphone au-dessus de l'horizon (degrés), à partir des angles W3C. */
export function inclinaisonCamera(betaDeg: number, gammaDeg: number): number {
  const rad = Math.PI / 180
  return Math.asin(Math.max(-1, Math.min(1, -Math.cos(betaDeg * rad) * Math.cos(gammaDeg * rad)))) / rad
}

/** Direction (repère est-nord) de l'axe arrière du téléphone, à partir des angles W3C (Z-X'-Y''). */
export function capCamera(alphaDeg: number, betaDeg: number, gammaDeg: number): number {
  const rad = Math.PI / 180
  const [ca, sa] = [Math.cos(alphaDeg * rad), Math.sin(alphaDeg * rad)]
  const sb = Math.sin(betaDeg * rad)
  const [cg, sg] = [Math.cos(gammaDeg * rad), Math.sin(gammaDeg * rad)]
  // Vecteur -Z du téléphone exprimé dans le repère terrestre (x = est, y = nord) ; seule sa
  // projection horizontale compte pour le cap.
  const est = -ca * sg - sa * sb * cg
  const nord = -sa * sg + ca * sb * cg
  return ((Math.atan2(est, nord) / rad) % 360 + 360) % 360
}
