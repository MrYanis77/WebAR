// Ancrage GPS en 3D : pose un modèle à une position géographique (latitude, longitude, hauteur au-dessus
// du sol, orientation) dans le repère SLAM du moteur de RA (8th Wall ou WebXR / ARCore).
//
// Le SLAM donne la pose de la caméra dans un repère local (Y vers le haut, unités proches du mètre),
// mais ne sait pas où est le nord ni où l'on est sur Terre. Deux familles de mesures, indépendantes :
//   - le cap de la caméra donné par la boussole (nord géographique, déclinaison corrigée), comparé à sa
//     direction dans le repère SLAM AU MÊME INSTANT et seulement caméra immobile : angle du nord dans le
//     repère SLAM (moyenne circulaire robuste : une perturbation magnétique est écartée) ;
//   - chaque position GPS brute (non lissée), associée à la position de la caméra dans le repère SLAM à sa
//     réception : emplacement d'un point géographique de référence. Le SLAM sert de modèle de mouvement :
//     les positions successives se moyennent sans retard même quand le visiteur marche, et les positions
//     aberrantes (multitrajets au pied des bâtiments, position Wi-Fi) sont écartées.
// L'incertitude du résultat est estimée honnêtement : les erreurs du GPS en ville persistent une dizaine
// de secondes (elles ne se moyennent pas d'une mesure à l'autre), et la boussole garde une erreur propre
// de quelques degrés, d'autant plus visible que le spectacle est loin.
// Elles sont gardées séparément : un GPS imprécis n'empêche pas d'utiliser la boussole. Sans aucune
// mesure de la boussole, le nord est supposé (le visiteur vise la position) jusqu'à la première mesure.
// Tout est calculé dans le téléphone (aucune position n'est envoyée).
import * as THREE from 'three'
import type { Coordonnees } from '../../commun/geo'
import type { PlacementGps } from '../../commun/types'
import type { Pose } from './contenu3d'

const RAYON_TERRE_M = 6_371_000
const RAD = Math.PI / 180
/** Hauteur supposée de la caméra au-dessus du sol (origine du repère SLAM, voir SceneRA). */
export const HAUTEUR_CAMERA_M = 1.6
/** Caméra pointée vers le ciel ou le sol : sa direction horizontale et le cap de la boussole sont peu fiables. */
const REGARD_VERTICAL_MAX = 0.85

// ------------------------------------------------------------------ réglages des mesures

/** Mesures de la boussole gardées (4 par seconde au plus : les 30 dernières secondes). */
const CAPS_MAX = 120
const INTERVALLE_CAP_MS = 250
/** Précision supposée d'une mesure de la boussole quand le téléphone ne l'indique pas (Android). */
const PRECISION_CAP_DEFAUT_DEG = 10
/** Écart minimal au nord moyen au-delà duquel une mesure est écartée (voiture, grille, armature…). */
const ECART_CAP_ABERRANT_MIN_DEG = 15
/** Erreur propre de la boussole, qui ne se moyenne pas (aimantation locale, calibrage) : plancher. */
const INCERTITUDE_NORD_MIN_DEG = 5
/** Nord supposé (le visiteur vise le spectacle) : incertitude de sa visée. */
const INCERTITUDE_NORD_SUPPOSE_DEG = 20

/** Positions GPS gardées (une par seconde environ : les 2 dernières minutes). */
const POSITIONS_MAX = 120
/** Durée de corrélation des erreurs du GPS (s) : en ville, un écart dû aux multitrajets persiste. */
const CORRELATION_GPS_S = 10
/** Meilleure précision crédible de la position moyenne d'un GPS de téléphone (m). */
const INCERTITUDE_POSITION_MIN_M = 2
/** Position écartée au-delà de ce nombre d'écarts types (et de ce minimum en mètres). */
const ECARTS_GPS_ABERRANT = 3
const ECART_GPS_ABERRANT_MIN_M = 10

// ------------------------------------------------------------------ géométrie

/** Décalage est / nord (mètres) de `b` par rapport à `a`, approximation plane valable sur quelques kilomètres. */
export function versEstNord(a: Coordonnees, b: Coordonnees): { est: number; nord: number } {
  const latMoy = ((a.latitude + b.latitude) / 2) * RAD
  return {
    est: (b.longitude - a.longitude) * RAD * Math.cos(latMoy) * RAYON_TERRE_M,
    nord: (b.latitude - a.latitude) * RAD * RAYON_TERRE_M,
  }
}

/**
 * Cap « SLAM » d'une direction horizontale : angle en degrés compté dans le sens des aiguilles d'une montre
 * depuis l'axe -Z, vu du dessus (même convention que le cap d'une boussole depuis le nord).
 */
export function capSlam(direction: THREE.Vector3): number {
  return Math.atan2(direction.x, -direction.z) / RAD
}

/** Vecteur horizontal du repère SLAM pour un décalage est / nord, `nordSlamDeg` étant le cap SLAM du nord. */
export function estNordVersSlam(est: number, nord: number, nordSlamDeg: number): THREE.Vector3 {
  const t = nordSlamDeg * RAD
  return new THREE.Vector3(nord * Math.sin(t) + est * Math.cos(t), 0, est * Math.sin(t) - nord * Math.cos(t))
}

/** Écart signé entre deux angles (degrés), entre -180 et 180. */
export function ecartAngle(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180
}

/** Cap SLAM du nord quand la caméra, de direction `regard` (repère SLAM), vise le cap `capDeg`. */
function nordDepuis(capDeg: number, regard: THREE.Vector3): number {
  return capSlam(new THREE.Vector3(regard.x, 0, regard.z)) - capDeg
}

// ------------------------------------------------------------------ nord : moyenne circulaire robuste

interface MesureCap {
  /** Cap SLAM du nord estimé par cette mesure (degrés). */
  nord: number
  poids: number
}

function moyenneCirculaire(mesures: MesureCap[]): number {
  let sx = 0
  let sy = 0
  for (const m of mesures) {
    sx += m.poids * Math.cos(m.nord * RAD)
    sy += m.poids * Math.sin(m.nord * RAD)
  }
  return Math.atan2(sy, sx) / RAD
}

/**
 * Nord du repère SLAM : moyenne circulaire pondérée, puis les mesures trop éloignées (au-delà de 3 écarts
 * absolus médians, 15° au moins) sont écartées et la moyenne recalculée. Une perturbation magnétique
 * passagère ne fait donc plus tourner toute la scène. Renvoie aussi l'écart type des mesures retenues.
 */
export function nordRobuste(mesures: MesureCap[]): { nord: number; ecartTypeDeg: number; retenues: number } | null {
  if (!mesures.length) return null
  let centre = moyenneCirculaire(mesures)
  let retenues = mesures
  for (let i = 0; i < 2; i++) {
    const ecarts = mesures.map((m) => Math.abs(ecartAngle(m.nord, centre))).sort((a, b) => a - b)
    const seuil = Math.max(ECART_CAP_ABERRANT_MIN_DEG, 3 * 1.4826 * ecarts[Math.floor(ecarts.length / 2)])
    const gardees = mesures.filter((m) => Math.abs(ecartAngle(m.nord, centre)) <= seuil)
    if (!gardees.length) break
    retenues = gardees
    centre = moyenneCirculaire(retenues)
  }
  let somme = 0
  let poids = 0
  for (const m of retenues) {
    somme += m.poids * ecartAngle(m.nord, centre) ** 2
    poids += m.poids
  }
  return { nord: centre, ecartTypeDeg: Math.sqrt(somme / poids), retenues: retenues.length }
}

// ------------------------------------------------------------------ historique de la caméra

interface PoseCamera {
  instant: number
  position: THREE.Vector3
  regard: THREE.Vector3
}

/** Durée gardée (ms) : couvre le retard des mesures de la boussole et du GPS. */
const DUREE_HISTORIQUE_MS = 3000
/** Caméra jugée immobile si sa direction varie de moins de 5° sur 0,4 s autour de la mesure (≈ 12°/s). */
const FENETRE_IMMOBILE_MS = 400
const ROTATION_IMMOBILE_MAX_DEG = 5
/** Saut de la caméra (m) en moins d'une demi-seconde : le suivi s'est réinitialisé, le repère a changé. */
const SAUT_SUIVI_M = 3

/**
 * Poses récentes de la caméra (une par image). Une mesure de la boussole ou du GPS arrive avec retard :
 * elle est associée à la pose de la caméra à son instant, et non à la pose du moment. La boussole du
 * téléphone est lissée par le système (elle « traîne » quand on tourne) : ses mesures ne sont retenues
 * que caméra immobile — auparavant, un visiteur qui balayait le décor pour chercher le spectacle
 * faussait le nord de 10 à 30°.
 */
export class HistoriqueCamera {
  private readonly poses: PoseCamera[] = []

  /** Ajoute la pose de l'image. Renvoie true si la caméra a « sauté » (suivi réinitialisé : repère changé). */
  ajouter(instant: number, position: THREE.Vector3, regard: THREE.Vector3): boolean {
    const derniere = this.poses.at(-1)
    const saut = !!derniere && instant - derniere.instant < 500 && derniere.position.distanceTo(position) > SAUT_SUIVI_M
    if (saut) this.poses.length = 0
    this.poses.push({ instant, position: position.clone(), regard: regard.clone() })
    while (this.poses.length > 1 && this.poses[0].instant < instant - DUREE_HISTORIQUE_MS) this.poses.shift()
    return saut
  }

  vider() {
    this.poses.length = 0
  }

  /** Pose la plus proche de `instant`, si l'historique le couvre (à 150 ms près). */
  a(instant: number): PoseCamera | null {
    const n = this.poses.length
    if (!n || instant < this.poses[0].instant - 150 || instant > this.poses[n - 1].instant + 150) return null
    let meilleure = this.poses[0]
    for (const p of this.poses) if (Math.abs(p.instant - instant) < Math.abs(meilleure.instant - instant)) meilleure = p
    return meilleure
  }

  /** Direction de la caméra à `instant` si elle était immobile autour de cet instant, sinon null. */
  regardImmobile(instant: number): THREE.Vector3 | null {
    const p = this.a(instant)
    if (!p) return null
    const cap = capSlam(p.regard)
    let voisines = 0
    for (const q of this.poses) {
      if (Math.abs(q.instant - instant) > FENETRE_IMMOBILE_MS / 2) continue
      voisines++
      if (Math.abs(ecartAngle(capSlam(q.regard), cap)) > ROTATION_IMMOBILE_MAX_DEG) return null
    }
    return voisines >= 2 ? p.regard : null
  }
}

// ------------------------------------------------------------------ ancrage

interface MesurePosition {
  position: Coordonnees
  /** Précision du GPS (mètres, rayon à 68 %) : la mesure pèse 1 / précision². */
  precisionM: number
  /** Position de la caméra dans le repère SLAM à la réception de la mesure. */
  camera: THREE.Vector3
  /** Instant de réception (horloge de performance.now()) : identifie la mesure. */
  instant: number
}

/** Correspondance repère géographique ↔ repère SLAM à un instant, avec son incertitude. */
interface Estimation {
  /** Position SLAM du point géographique de référence (y sans objet). */
  origine: THREE.Vector3
  /** Hauteur du sol dans le repère SLAM. */
  solY: number
  nordSlamDeg: number
  /** Incertitude (m, 68 %) de la position du visiteur dans le repère géographique. */
  incertitudePositionM: number
  /** Incertitude (degrés) du nord. */
  incertitudeNordDeg: number
  /** Position moyenne du visiteur pendant les mesures (est / nord depuis la référence, m) : bras de levier du nord. */
  centre: { est: number; nord: number }
  positionsRetenues: number
  capsRetenus: number
}

/** Pose d'un placement GPS et incertitude de sa position (m, 68 %), erreur du nord comprise. */
export type PoseGps = Pose & { incertitudeM: number }

/** Correspondance repère géographique ↔ repère SLAM, affinée mesure après mesure. */
export class AncrageGps {
  private readonly caps: (MesureCap & { instant: number })[] = []
  private readonly positions: MesurePosition[] = []
  /** Point géographique de référence (la première position), proche du visiteur. */
  private reference: Coordonnees | null = null
  /** Nord supposé faute de boussole (le visiteur vise la position) ; ignoré dès la première mesure de la boussole. */
  private nordSuppose: number | null = null

  /** Au moins une mesure de la boussole : le nord n'est plus supposé. */
  get boussole() {
    return this.caps.length > 0
  }

  get nombrePositions() {
    return this.positions.length
  }

  get nombreCaps() {
    return this.caps.length
  }

  /**
   * Mesure de la boussole : `capDeg` cap géographique de la caméra (0 = nord), `regard` sa direction dans le
   * repère SLAM AU MÊME INSTANT (HistoriqueCamera.regardImmobile). Ignorée si la caméra vise le ciel ou le
   * sol, ou si elle suit de trop près la précédente. Renvoie true si elle est retenue.
   */
  ajouterCap(capDeg: number, regard: THREE.Vector3, precisionDeg: number | null = null, instant = performance.now()): boolean {
    if (Math.abs(regard.clone().normalize().y) > REGARD_VERTICAL_MAX) return false
    const dernier = this.caps.at(-1)
    if (dernier && instant >= dernier.instant && instant - dernier.instant < INTERVALLE_CAP_MS) return false
    const precision = Math.max(2, precisionDeg ?? PRECISION_CAP_DEFAUT_DEG)
    this.caps.push({ nord: nordDepuis(capDeg, regard), poids: 1 / precision ** 2, instant })
    if (this.caps.length > CAPS_MAX) this.caps.shift()
    return true
  }

  /**
   * Position GPS brute du téléphone (non lissée : le SLAM sert de modèle de mouvement), reçue à `instant`,
   * et position de la caméra dans le repère SLAM à cet instant. Chaque mesure n'est comptée qu'une fois.
   */
  ajouterPosition(position: Coordonnees, precisionM: number, camera: THREE.Vector3, instant: number): boolean {
    if (this.positions.some((m) => m.instant === instant)) return false
    this.reference ??= position
    this.positions.push({ position, precisionM: Math.max(1, precisionM || 1), camera: camera.clone(), instant })
    if (this.positions.length > POSITIONS_MAX) this.positions.shift()
    return true
  }

  /** Sans boussole : on suppose que la caméra, de direction `regard`, vise le cap `capDeg`. */
  supposerNord(capDeg: number, regard: THREE.Vector3) {
    this.nordSuppose = nordDepuis(capDeg, regard)
  }

  vider() {
    this.caps.length = 0
    this.positions.length = 0
    this.reference = null
    this.nordSuppose = null
  }

  /** Estimation courante ; null tant qu'il manque une position GPS ou le nord (ni boussole ni nord supposé). */
  private estimer(): Estimation | null {
    const cap = nordRobuste(this.caps)
    const nordSlamDeg = cap?.nord ?? this.nordSuppose
    const reference = this.reference
    if (!reference || !this.positions.length || nordSlamDeg === null) return null

    // Chaque position donne une estimation de l'origine : caméra − (décalage géographique tourné vers le SLAM).
    const mesures = this.positions.map((m) => {
      const d = versEstNord(reference, m.position)
      return { m, d, origine: m.camera.clone().sub(estNordVersSlam(d.est, d.nord, nordSlamDeg)), poids: 1 / m.precisionM ** 2 }
    })
    type M = (typeof mesures)[number]
    const moyenne = (liste: M[]) => {
      const origine = new THREE.Vector3()
      const centre = { est: 0, nord: 0 }
      let sol = 0
      let poids = 0
      for (const x of liste) {
        origine.addScaledVector(x.origine, x.poids)
        centre.est += x.d.est * x.poids
        centre.nord += x.d.nord * x.poids
        sol += (x.m.camera.y - HAUTEUR_CAMERA_M) * x.poids
        poids += x.poids
      }
      origine.divideScalar(poids)
      centre.est /= poids
      centre.nord /= poids
      // Dispersion réelle des positions autour de la moyenne (m) : en ville, souvent plus grande que la
      // précision annoncée par le téléphone.
      let dispersion = 0
      for (const x of liste) dispersion += x.poids * ((x.origine.x - origine.x) ** 2 + (x.origine.z - origine.z) ** 2)
      return { origine, centre, solY: sol / poids, poids, dispersionM: Math.sqrt(dispersion / poids) }
    }

    let retenues = mesures
    let r = moyenne(retenues)
    // Positions aberrantes (multitrajets, position Wi-Fi) écartées.
    if (mesures.length >= 3) {
      const gardees = mesures.filter((x) => {
        const ecart = Math.hypot(x.origine.x - r.origine.x, x.origine.z - r.origine.z)
        return ecart <= Math.max(ECART_GPS_ABERRANT_MIN_M, ECARTS_GPS_ABERRANT * Math.max(x.m.precisionM, r.dispersionM))
      })
      if (gardees.length && gardees.length < retenues.length) {
        retenues = gardees
        r = moyenne(retenues)
      }
    }

    // Incertitude de la moyenne : précision typique (ou dispersion observée, si plus grande), divisée par la
    // racine du nombre de mesures indépendantes. Erreurs corrélées sur τ = CORRELATION_GPS_S : la moyenne
    // sur une durée T en vaut 1 + T / 2τ (et non une par seconde).
    const n = retenues.length
    const precisionTypique = Math.max(Math.sqrt(n / r.poids), r.dispersionM)
    const instants = retenues.map((x) => x.m.instant)
    const dureeS = (Math.max(...instants) - Math.min(...instants)) / 1000
    const independantes = Math.min(n, 1 + dureeS / (2 * CORRELATION_GPS_S))
    const incertitudePositionM = Math.max(INCERTITUDE_POSITION_MIN_M, precisionTypique / Math.sqrt(independantes))
    const incertitudeNordDeg = cap ? Math.max(INCERTITUDE_NORD_MIN_DEG, cap.ecartTypeDeg / Math.sqrt(Math.min(cap.retenues, 10))) : INCERTITUDE_NORD_SUPPOSE_DEG

    return {
      origine: r.origine,
      solY: r.solY,
      nordSlamDeg,
      incertitudePositionM,
      incertitudeNordDeg,
      centre: r.centre,
      positionsRetenues: n,
      capsRetenus: cap?.retenues ?? 0,
    }
  }

  /**
   * Position SLAM d'un point géographique, `hauteurM` au-dessus du sol (caméra à 1,6 m du sol), et son
   * incertitude. Renvoie null tant qu'il manque une position GPS ou le nord.
   */
  versSlam(cible: Coordonnees, hauteurM: number): { position: THREE.Vector3; nordSlamDeg: number; incertitudeM: number } | null {
    const e = this.estimer()
    if (!e || !this.reference) return null
    const d = versEstNord(this.reference, cible)
    const position = e.origine.clone().add(estNordVersSlam(d.est, d.nord, e.nordSlamDeg))
    position.y = e.solY + hauteurM
    // Une erreur du nord déplace le point d'autant plus qu'il est loin des positions mesurées.
    const levier = Math.hypot(d.est - e.centre.est, d.nord - e.centre.nord)
    const incertitudeM = Math.hypot(e.incertitudePositionM, levier * e.incertitudeNordDeg * RAD)
    return { position, nordSlamDeg: e.nordSlamDeg, incertitudeM }
  }

  /**
   * Pose du modèle pour un placement GPS : à sa position, debout, sa face avant tournée vers le cap
   * demandé, ou vers le visiteur si aucune orientation n'est fixée.
   */
  pose(placement: PlacementGps, camera: THREE.Vector3): PoseGps | null {
    const r = this.versSlam(placement, placement.hauteurM)
    if (!r) return null
    const avant =
      placement.orientationDeg !== undefined
        ? estNordVersSlam(Math.sin(placement.orientationDeg * RAD), Math.cos(placement.orientationDeg * RAD), r.nordSlamDeg)
        : camera.clone().sub(r.position).setY(0)
    if (avant.lengthSq() < 1e-6) avant.set(0, 0, 1)
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(avant.x, avant.z))
    return { position: r.position, rotation, taille: placement.tailleM, incertitudeM: r.incertitudeM }
  }

  /** Mesures retenues et incertitudes, pour le panneau de diagnostic. */
  diagnostic(): string {
    const e = this.estimer()
    if (!e) return `${this.positions.length} pos., ${this.caps.length} caps (incomplet)`
    return `pos. ±${e.incertitudePositionM.toFixed(1)} m (${e.positionsRetenues}/${this.positions.length}) · nord ±${e.incertitudeNordDeg.toFixed(0)}° (${e.capsRetenus}/${this.caps.length})`
  }
}

// ------------------------------------------------------------------ alimentation de l'ancrage

/** Mesure de la boussole reçue entre deux échantillonnages. */
export interface CapEnAttente {
  valeur: number
  precisionDeg: number | null
  instant: number
}

/** Mesure brute du GPS (voir contexte/position.tsx). */
export interface MesureGpsRA {
  coords: Coordonnees
  precisionM: number
  instant: number
}

/** Une mesure du GPS reçue avant l'historique de la caméra n'est utilisée que pour démarrer l'ancrage. */
const AGE_GPS_MAX_MS = 3000
/** Mesures de la boussole gardées entre deux échantillonnages (elle en envoie jusqu'à 60 par seconde). */
export const CAPS_EN_ATTENTE_MAX = 64
/** Mesure de la boussole prise sans vérifier que la caméra était immobile (au placement) : faible poids. */
export const PRECISION_CAP_NON_VERIFIE_DEG = 20

/**
 * Mesures de la boussole reçues depuis le dernier échantillonnage : chacune est associée à la direction de
 * la caméra à son instant, et seulement si la caméra était immobile. La liste est vidée.
 */
export function integrerCaps(ancrage: AncrageGps, historique: HistoriqueCamera, enAttente: CapEnAttente[]) {
  for (const c of enAttente) {
    const regard = historique.regardImmobile(c.instant)
    if (regard) ancrage.ajouterCap(c.valeur, regard, c.precisionDeg, c.instant)
  }
  enAttente.length = 0
}

/**
 * Position GPS brute associée à la position de la caméra à sa réception. Une mesure plus ancienne que
 * l'historique n'est gardée que si l'ancrage n'en a encore aucune (`cameraActuelle` sert alors).
 */
export function integrerPosition(ancrage: AncrageGps, historique: HistoriqueCamera, mesure: MesureGpsRA, cameraActuelle: THREE.Vector3, maintenant: number): boolean {
  const pose = historique.a(mesure.instant)
  if (pose) return ancrage.ajouterPosition(mesure.coords, mesure.precisionM, pose.position, mesure.instant)
  if (ancrage.nombrePositions && maintenant - mesure.instant > AGE_GPS_MAX_MS) return false
  return ancrage.ajouterPosition(mesure.coords, mesure.precisionM, cameraActuelle, mesure.instant)
}

// ------------------------------------------------------------------ stabilisation de la pose affichée

/** Juste après le placement, la pose suit chaque nouvelle estimation pendant cette durée (ms). */
const DUREE_AFFINAGE_MS = 4000
/** Ensuite, elle ne bouge que pour un écart d'au moins 0,75 m et de la moitié de l'incertitude. */
const ECART_RECALAGE_MIN_M = 0.75
const PART_INCERTITUDE_RECALAGE = 0.5

/**
 * Stabilisation d'un placement GPS : le spectacle reste immobile dans le décor (le visiteur qui marche le
 * voit grandir, rapetisser, changer d'angle) au lieu de suivre chaque variation de l'estimation, mais il
 * rejoint sa nouvelle place quand l'estimation s'en écarte nettement (plus de la moitié de son
 * incertitude). Auparavant, le spectacle était figé définitivement au bout de 5 s, même posé d'après une
 * position fausse de 15 m : il ne se recalait plus jamais.
 */
export class StabilisationGps {
  private debut: number | null = null
  private retenue: THREE.Vector3 | null = null
  /** Incertitude (m) de la pose affichée ; null avant le placement. */
  incertitudeM: number | null = null

  demarrer(maintenant: number) {
    this.debut = maintenant
    this.retenue = null
    this.incertitudeM = null
  }

  arreter() {
    this.debut = null
    this.retenue = null
    this.incertitudeM = null
  }

  /** Nouvelle estimation de la position : true si la pose affichée doit la rejoindre (`forcer` : nord trouvé). */
  accepter(position: THREE.Vector3, incertitudeM: number, maintenant: number, forcer = false): boolean {
    if (this.debut === null) return false
    const seuil = Math.max(ECART_RECALAGE_MIN_M, PART_INCERTITUDE_RECALAGE * incertitudeM)
    const suivre = forcer || !this.retenue || maintenant - this.debut < DUREE_AFFINAGE_MS || this.retenue.distanceTo(position) > seuil
    if (!suivre) return false
    this.retenue = position.clone()
    this.incertitudeM = incertitudeM
    return true
  }
}

// ------------------------------------------------------------------ suivi complet, pour les scènes de RA

/** Intervalle (ms) entre deux calculs de la pose d'un placement GPS (l'estimation parcourt toutes les mesures). */
const INTERVALLE_POSE_MS = 250
/** Dernière mesure de la boussole utilisable au placement si aucune n'a encore été retenue (ms). */
const AGE_CAP_PLACEMENT_MAX_MS = 1000
/**
 * Attente maximale de la boussole après la demande de placement (ms). Au-delà (boussole absente ou
 * refusée), la scène pose le spectacle devant le visiteur : sans le nord, aucune position géographique
 * ne peut être convertie dans le repère du suivi.
 */
export const DELAI_BOUSSOLE_MS = 3000
/**
 * Première pose seulement si la position du visiteur est connue à mieux que ce seuil (m). Constaté sur
 * téléphone, à l'intérieur : GPS à ±49 m à l'ouverture, ±5 m trente secondes plus tard ; le modèle posé
 * aussitôt s'était ensuite déplacé de 15 m.
 */
const INCERTITUDE_PREMIERE_POSE_M = 25
/** Attente maximale d'une position assez précise (ms) ; au-delà, la scène pose le spectacle devant le visiteur. */
export const DELAI_GPS_PRECIS_MS = 8000

export type EtatSuiviGps = 'inactif' | 'attente-gps' | 'attente-nord' | 'attente-precision' | 'ancre'

/** Pose d'un placement GPS et hauteur du sol sous le modèle (repère du suivi), pour l'ombre portée. */
export type PoseAncree = PoseGps & { solY: number }

/**
 * Suivi complet d'un placement GPS dans une scène de RA (8th Wall ou WebXR) : historique de la caméra,
 * mesures du GPS et de la boussole (alimentées pendant toute la séance, même avant le placement), pose du
 * modèle à ses coordonnées et stabilisation. Le modèle est ensuite tenu par le SLAM : il ne suit pas la
 * caméra et ne bouge que si l'estimation s'écarte nettement de sa place (StabilisationGps).
 */
export class SuiviGps {
  readonly ancrage = new AncrageGps()
  private readonly historique = new HistoriqueCamera()
  private readonly stabilisation = new StabilisationGps()
  private readonly capsEnAttente: CapEnAttente[] = []
  private dernierCap: CapEnAttente | null = null
  /** Instant de la dernière mesure GPS intégrée (chaque mesure ne l'est qu'une fois). */
  private derniereMesureGps: number | null = null
  private placement: PlacementGps | null = null
  /** Repli devant le visiteur déjà signalé pour ce placement (boussole absente ou GPS imprécis). */
  private repliFait = false
  /** Cap géographique de la face avant, figé à la première pose d'un modèle « face au visiteur ». */
  private orientationFigee: number | undefined
  private debut = 0
  private dernierCalcul = -Infinity
  /** Dernière pose appliquée (diagnostic). */
  derniere: PoseAncree | null = null

  /** Mesure de la boussole (cap géographique de la caméra), à brancher sur suivreCap. */
  cap(valeur: number, precisionDeg: number | null, instant: number) {
    const c = { valeur, precisionDeg, instant }
    this.dernierCap = c
    this.capsEnAttente.push(c)
    if (this.capsEnAttente.length > CAPS_EN_ATTENTE_MAX) this.capsEnAttente.shift()
  }

  /** Placement GPS en cours (null : modèle posé autrement, ou aucun). */
  get placementCourant(): PlacementGps | null {
    return this.placement
  }

  get etat(): EtatSuiviGps {
    if (!this.placement) return 'inactif'
    if (!this.ancrage.nombrePositions) return 'attente-gps'
    if (!this.ancrage.boussole) return 'attente-nord'
    return this.derniere ? 'ancre' : 'attente-precision'
  }

  /**
   * Placement GPS impossible : aucune mesure de la boussole après DELAI_BOUSSOLE_MS, ou aucune position
   * assez précise après DELAI_GPS_PRECIS_MS. La scène pose alors le spectacle devant le visiteur.
   */
  repli(maintenant: number): 'boussole' | 'gps' | null {
    if (!this.placement || this.derniere || this.repliFait) return null
    const attente = maintenant - this.debut
    const raison = !this.ancrage.boussole && attente > DELAI_BOUSSOLE_MS ? 'boussole' : attente > DELAI_GPS_PRECIS_MS ? 'gps' : null
    // Signalé une seule fois : le placement GPS reste demandé. La scène pose le spectacle devant le
    // visiteur en attendant, puis l'envoie à ses coordonnées dès que la boussole et le GPS le permettent
    // (avant, le repli était définitif : le spectacle restait devant le visiteur toute la séance).
    if (raison) this.repliFait = true
    return raison
  }

  /** Spectacle posé devant le visiteur en attendant la première pose GPS (repli provisoire). */
  get enRepli(): boolean {
    return this.repliFait && !!this.placement && !this.derniere
  }

  /**
   * Pose le modèle à ses coordonnées géographiques. `regard` : direction actuelle de la caméra (repère
   * du suivi). Si la boussole n'a encore aucune mesure retenue (caméra jamais immobile), la plus récente
   * sert, avec un faible poids.
   */
  placer(placement: PlacementGps, maintenant: number, regard: THREE.Vector3, dejaPose = false) {
    this.placement = placement
    // dejaPose : le modèle est déjà visible (posé devant le visiteur) ; il y reste jusqu'à la première
    // pose GPS, qu'il rejoint alors d'un coup (comme après un repli).
    this.repliFait = dejaPose
    this.orientationFigee = undefined
    this.debut = maintenant
    this.dernierCalcul = -Infinity
    this.derniere = null
    this.stabilisation.demarrer(maintenant)
    const c = this.dernierCap
    if (!this.ancrage.nombreCaps && c && maintenant - c.instant < AGE_CAP_PLACEMENT_MAX_MS)
      this.ancrage.ajouterCap(c.valeur, this.historique.a(c.instant)?.regard ?? regard, PRECISION_CAP_NON_VERIFIE_DEG, c.instant)
  }

  /** Le modèle n'est plus posé par GPS (posé devant le visiteur, ou retiré) ; les mesures continuent. */
  abandonner() {
    this.placement = null
    this.repliFait = false
    this.derniere = null
    this.stabilisation.arreter()
  }

  /**
   * À chaque image : pose de la caméra dans le repère du suivi et dernière mesure GPS brute. Renvoie la
   * nouvelle pose du modèle quand elle doit changer (première pose, recalage net), sinon null.
   */
  image(maintenant: number, camera: THREE.Vector3, regard: THREE.Vector3, gps: MesureGpsRA | null): PoseAncree | null {
    if (this.historique.ajouter(maintenant, camera, regard)) {
      // Suivi réinitialisé (saut de la caméra) : le repère a changé, les mesures sont à refaire. La
      // dernière position GPS est réutilisée aussitôt : le modèle retrouve sa place géographique.
      this.ancrage.vider()
      this.derniereMesureGps = null
      if (this.placement) this.stabilisation.demarrer(maintenant)
    }
    integrerCaps(this.ancrage, this.historique, this.capsEnAttente)
    if (gps && gps.instant !== this.derniereMesureGps) {
      this.derniereMesureGps = gps.instant
      integrerPosition(this.ancrage, this.historique, gps, camera, maintenant)
    }

    const p = this.placement
    if (!p || maintenant - this.dernierCalcul < INTERVALLE_POSE_MS) return null
    this.dernierCalcul = maintenant
    // « Face au visiteur » : orientation figée à la première pose (cap géographique), pour que le visiteur
    // puisse ensuite tourner autour du modèle sans qu'il pivote avec lui.
    if (p.orientationDeg === undefined && this.orientationFigee === undefined) {
      const r = this.ancrage.versSlam(p, p.hauteurM)
      if (!r) return null
      const avant = camera.clone().sub(r.position).setY(0)
      this.orientationFigee = avant.lengthSq() < 1e-6 ? 0 : (((capSlam(avant) - r.nordSlamDeg) % 360) + 360) % 360
    }
    const pose = this.ancrage.pose(this.orientationFigee === undefined ? p : { ...p, orientationDeg: this.orientationFigee }, camera)
    if (!pose) return null
    // Première pose : attendre une position exploitable (le modèle ne se déplacera pas de 15 m ensuite).
    if (!this.derniere && pose.incertitudeM > INCERTITUDE_PREMIERE_POSE_M) {
      this.orientationFigee = undefined
      return null
    }
    // Les secondes d'affinage (la pose suit chaque estimation) partent de la première pose.
    if (!this.derniere) this.stabilisation.demarrer(maintenant)
    if (!this.stabilisation.accepter(pose.position, pose.incertitudeM, maintenant)) return null
    this.derniere = { ...pose, solY: pose.position.y - p.hauteurM }
    return this.derniere
  }

  /** État de l'ancrage pour le panneau de diagnostic. */
  diagnostic(): Record<string, string> {
    const libelle: Record<EtatSuiviGps, string> = {
      inactif: 'aucun placement GPS',
      'attente-gps': 'attente du GPS',
      'attente-nord': 'attente de la boussole',
      'attente-precision': `attente d'un GPS à ±${INCERTITUDE_PREMIERE_POSE_M} m`,
      ancre: 'posé à ses coordonnées',
    }
    const d = this.derniere
    return {
      ancrage: `${libelle[this.etat]} · ${this.ancrage.diagnostic()}`,
      'pose gps': d ? `x ${d.position.x.toFixed(2)}, y ${d.position.y.toFixed(2)}, z ${d.position.z.toFixed(2)} · ±${d.incertitudeM.toFixed(1)} m` : '—',
    }
  }
}
