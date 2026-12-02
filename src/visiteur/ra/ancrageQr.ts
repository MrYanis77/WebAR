// Ancrage de l'animation d'affiche sur son QR code. La reconnaissance de l'image entière (8th Wall)
// échoue quand l'affiche n'est vue qu'en partie, projetée, délavée ou abîmée ; le QR code, lui, reste
// lisible. Ses quatre coins dans l'image de la caméra donnent le plan de l'affiche et son orientation ;
// sa place sur l'affiche (placement choisi dans le back-office, même calcul que exportAffiche.ts et
// genererPDF.ts) donne le centre de l'affiche. On obtient ainsi la même pose qu'une cible reconnue :
// le modèle est posé avec poseSurCible(), exactement comme sur l'affiche reconnue.
import QRCode from 'qrcode'
import * as THREE from 'three'
import type { GeometrieAffiche } from '../../commun/impression'
import type { PlacementQr } from '../../commun/types'
import type { DetailCible } from './moteur'

/** Coins du QR code dans l'image de la caméra, en fractions (0 à 1, origine en haut à gauche). */
export interface CoinsQr {
  texte: string
  /** Haut-gauche, haut-droite, bas-droite, bas-gauche du QR code (sens de lecture du code). */
  coins: [number, number][]
}

export type DetecteurCoins = (video: HTMLVideoElement) => Promise<CoinsQr | null>

interface BarcodeNatif {
  detect(source: CanvasImageSource): Promise<{ rawValue: string; cornerPoints: { x: number; y: number }[] }[]>
}
type ConstructeurBarcode = (new (o: { formats: string[] }) => BarcodeNatif) & { getSupportedFormats?: () => Promise<string[]> }

/** Largeur maximale de l'image analysée par jsQR (px). */
const LARGEUR_ANALYSE = 720

/** Détecteur du navigateur (Chrome Android) s'il existe, sinon jsQR (Safari iPhone). */
export async function creerDetecteurCoins(): Promise<DetecteurCoins> {
  const Natif = (window as unknown as { BarcodeDetector?: ConstructeurBarcode }).BarcodeDetector
  if (Natif) {
    try {
      const formats = (await Natif.getSupportedFormats?.()) ?? ['qr_code']
      if (formats.includes('qr_code')) {
        const detecteur = new Natif({ formats: ['qr_code'] })
        return async (video) => {
          const r = (await detecteur.detect(video))[0]
          if (!r || r.cornerPoints?.length !== 4 || !video.videoWidth) return null
          return { texte: r.rawValue, coins: r.cornerPoints.map((p) => [p.x / video.videoWidth, p.y / video.videoHeight]) }
        }
      }
    } catch {
      /* détecteur natif inutilisable : jsQR prend le relais */
    }
  }
  const { default: jsQR } = await import('jsqr')
  const toile = document.createElement('canvas')
  return async (video) => {
    const echelle = Math.min(1, LARGEUR_ANALYSE / video.videoWidth)
    const l = Math.round(video.videoWidth * echelle)
    const h = Math.round(video.videoHeight * echelle)
    if (!l || !h) return null
    toile.width = l
    toile.height = h
    const ctx = toile.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, l, h)
    const r = jsQR(ctx.getImageData(0, 0, l, h).data, l, h, { inversionAttempts: 'dontInvert' })
    if (!r) return null
    const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = r.location
    return { texte: r.data, coins: [a, b, c, d].map((p) => [p.x / l, p.y / h]) }
  }
}

/** Nombre de modules (côté) du QR code d'un texte, tel que l'affiche l'imprime (correction « M »). */
const modulesCache = new Map<string, number>()
function nombreModules(texte: string): number {
  let n = modulesCache.get(texte)
  if (n === undefined) {
    n = QRCode.create(texte, { errorCorrectionLevel: 'M' }).modules.size
    modulesCache.set(texte, n)
  }
  return n
}

/**
 * Carré des modules du QR code sur l'affiche imprimée, en mètres depuis le coin haut-gauche de l'image :
 * bloc blanc de `taille` × largeur, marge de 7 % s'il a un fond, QR code dessiné avec 1 module de marge.
 */
function carreQrSurAffiche(placement: PlacementQr, g: GeometrieAffiche, modules: number) {
  const bloc = placement.taille * g.imageL
  const marge = placement.fond ? bloc * 0.07 : 0
  const module = (bloc - 2 * marge) / (modules + 2)
  const cote = module * modules
  const gauche = placement.x * g.imageL + marge + module
  const haut = placement.y * g.imageH + marge + module
  return { cote, centreX: gauche + cote / 2, centreY: haut + cote / 2 }
}

/** Instantané de la caméra (pose et projection) au moment où l'image analysée a été prise. */
export interface VueCamera {
  position: THREE.Vector3
  monde: THREE.Matrix4
  projectionInverse: THREE.Matrix4
}

export function instantaneCamera(camera: THREE.PerspectiveCamera): VueCamera {
  camera.updateMatrixWorld()
  return {
    position: camera.getWorldPosition(new THREE.Vector3()),
    monde: camera.matrixWorld.clone(),
    projectionInverse: camera.projectionMatrix.clone().invert(),
  }
}

/** Rayon (direction dans la scène) passant par un point de l'image, en fractions (0 à 1). */
function rayon(vue: VueCamera, [u, v]: [number, number]): THREE.Vector3 {
  const p = new THREE.Vector3(u * 2 - 1, 1 - v * 2, 0.5).applyMatrix4(vue.projectionInverse).applyMatrix4(vue.monde)
  return p.sub(vue.position).normalize()
}

/** Une lecture du QR code : ligne de visée de son centre, orientation et taille apparente de l'affiche. */
export interface MesureQr {
  /** Position de la caméra et direction du centre du QR code (repère de la scène). */
  origine: THREE.Vector3
  direction: THREE.Vector3
  /** Axes de l'affiche : vers sa droite, et sa normale (vers le visiteur). */
  droite: THREE.Vector3
  normale: THREE.Vector3
  /** Côté du QR code divisé par sa distance (taille apparente, indépendante de l'échelle). */
  tailleAngulaire: number
  /** Distance du centre du QR code s'il avait sa taille imprimée. */
  distanceImprimee: number
  /** Distance mesurée par le SLAM (points de l'environnement sous le QR code), si plausible. */
  distanceSlam: number | null
}

/**
 * Lecture des coins du QR code : le carré donne le plan et l'orientation de l'affiche ; seule la distance
 * reste inconnue (un QR code deux fois plus grand deux fois plus loin donne la même image). Renvoie null
 * si les coins ne forment pas un carré vu de face plausible.
 */
export function mesurerQr(
  coins: [number, number][],
  vue: VueCamera,
  placement: PlacementQr,
  g: GeometrieAffiche,
  modules: number,
  distanceMesuree?: (centre: [number, number]) => number | null,
): MesureQr | null {
  const r = coins.map((c) => rayon(vue, c))
  // Les coins d'un carré forment un parallélogramme : Q0 + Q2 = Q1 + Q3, avec Qi = ti · ri.
  // t0 = 1 : système linéaire 3 × 3 qui donne la forme du carré à un facteur d'échelle près.
  const m = new THREE.Matrix3().set(-r[1].x, r[2].x, -r[3].x, -r[1].y, r[2].y, -r[3].y, -r[1].z, r[2].z, -r[3].z)
  if (Math.abs(m.determinant()) < 1e-9) return null
  const t = new THREE.Vector3().copy(r[0]).negate().applyMatrix3(m.invert())
  const ts = [1, t.x, t.y, t.z]
  if (ts.some((x) => !(x > 0))) return null
  const q = r.map((ri, i) => ri.clone().multiplyScalar(ts[i]))
  const cotes = [0, 1, 2, 3].map((i) => q[i].distanceTo(q[(i + 1) % 4]))
  const coteMoyen = cotes.reduce((a, b) => a + b) / 4
  // Carré trop déformé (lecture partielle, reflet) : mesure rejetée.
  if (Math.min(...cotes) / Math.max(...cotes) < 0.6) return null

  const droite = q[1].clone().sub(q[0]).add(q[2].clone().sub(q[3])).normalize()
  const bas = q[3].clone().sub(q[0]).add(q[2].clone().sub(q[1])).normalize()
  const normale = droite.clone().cross(bas.negate()).normalize()
  const centreQr = q.reduce((s, x) => s.add(x), new THREE.Vector3()).multiplyScalar(0.25)
  // Face imprimée tournée vers la caméra, sinon les coins sont dans le désordre.
  if (normale.dot(centreQr) >= 0) return null

  // Ligne de visée et taille apparente lues directement sur les coins (angles entre leurs rayons) : bien
  // moins sensibles au bruit que le carré reconstruit en 3D. Côté le plus long des deux directions :
  // une affiche vue de biais raccourcit l'autre.
  const direction = r.reduce((s, x) => s.add(x), new THREE.Vector3()).normalize()
  const angle = (i: number, j: number) => r[i].angleTo(r[j])
  const tailleAngulaire = Math.max((angle(0, 1) + angle(3, 2)) / 2, (angle(0, 3) + angle(1, 2)) / 2)
  if (!(tailleAngulaire > 0) || coteMoyen <= 0) return null
  const distanceImprimee = carreQrSurAffiche(placement, g, modules).cote / tailleAngulaire
  const centreImage: [number, number] = [(coins[0][0] + coins[2][0]) / 2, (coins[0][1] + coins[2][1]) / 2]
  const mesuree = distanceMesuree?.(centreImage) ?? null
  return {
    origine: vue.position.clone(),
    direction,
    droite,
    normale,
    tailleAngulaire,
    distanceImprimee,
    // Distance du SLAM gardée seulement si elle est plausible (affiche projetée, agrandie…).
    distanceSlam: mesuree && mesuree / distanceImprimee > 0.25 && mesuree / distanceImprimee < 8 ? mesuree : null,
  }
}

/**
 * Point du centre du QR code vu depuis plusieurs endroits : point le plus proche de toutes les lignes de
 * visée (moindres carrés). Il ne dépend que des positions de la caméra suivies par le SLAM, donc il est
 * exact quelle que soit la taille réelle de l'affiche. Renvoie null tant que le visiteur ne s'est pas assez
 * déplacé (moins de BASE_TRIANGULATION de la distance) : la profondeur serait trop imprécise.
 */
export const BASE_TRIANGULATION = 0.12
export function triangulerQr(mesures: Pick<MesureQr, 'origine' | 'direction'>[], distanceApprochee: number): THREE.Vector3 | null {
  if (mesures.length < 6) return null
  let base = 0
  for (const a of mesures) for (const b of mesures) base = Math.max(base, a.origine.distanceTo(b.origine))
  if (base < BASE_TRIANGULATION * distanceApprochee) return null
  // Somme des (I − d·dᵀ) et des (I − d·dᵀ)·o (matrice symétrique).
  const a = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  const b = new THREE.Vector3()
  for (const { origine: o, direction: d } of mesures) {
    const m = [1 - d.x * d.x, -d.x * d.y, -d.x * d.z, -d.y * d.x, 1 - d.y * d.y, -d.y * d.z, -d.z * d.x, -d.z * d.y, 1 - d.z * d.z]
    for (let i = 0; i < 9; i++) a[i] += m[i]
    b.x += m[0] * o.x + m[1] * o.y + m[2] * o.z
    b.y += m[3] * o.x + m[4] * o.y + m[5] * o.z
    b.z += m[6] * o.x + m[7] * o.y + m[8] * o.z
  }
  const matrice = new THREE.Matrix3().fromArray(a)
  if (Math.abs(matrice.determinant()) < 1e-9) return null
  const point = b.applyMatrix3(matrice.invert())
  // Point devant la caméra, à une distance plausible.
  const dernier = mesures[mesures.length - 1]
  const distance = point.clone().sub(dernier.origine).dot(dernier.direction)
  return distance > 0.25 * distanceApprochee && distance < 8 * distanceApprochee ? point : null
}

/** Point médian (coordonnée par coordonnée) : insensible aux quelques points aberrants. */
export function pointMedian(points: THREE.Vector3[]): THREE.Vector3 {
  const mediane = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]
  return new THREE.Vector3(mediane(points.map((p) => p.x)), mediane(points.map((p) => p.y)), mediane(points.map((p) => p.z)))
}

/** Lectures réunies pour une pose : chacune est un peu bruitée (coins lus au pixel près). */
export const LECTURES_POSE = 6
/** Écart d'orientation au-delà duquel une lecture est écartée (reflet, coin mal lu). */
const ECART_ORIENTATION_MAX = (12 * Math.PI) / 180

/**
 * Pose de l'affiche (même forme qu'une cible reconnue par 8th Wall : centre, orientation, hauteur de la
 * cible en unités de la scène) tirée des dernières lectures du QR code. Chaque lecture d'un QR code de
 * quelques dizaines de pixels a une orientation imprécise ; la pose réunit donc LECTURES_POSE lectures
 * (orientations moyennées sans les lectures aberrantes, centre médian). Affiche à peu près verticale
 * (au mur) : elle est redressée à la verticale exacte, ce qui supprime le bruit de tangage et de roulis.
 * `reference` : point du centre du QR code connu (triangulation, SLAM), sinon la taille imprimée fixe la
 * distance de chaque lecture. Renvoie null s'il n'y a pas assez de lectures concordantes.
 */
export function poseAfficheQr(
  mesures: MesureQr[],
  reference: THREE.Vector3 | null,
  placement: PlacementQr,
  g: GeometrieAffiche,
  modules: number,
): DetailCible | null {
  const recentes = mesures.slice(-LECTURES_POSE * 2)
  if (recentes.length < LECTURES_POSE) return null
  // Orientation : normale médiane, puis moyenne des lectures proches d'elle. QR code trop petit dans
  // l'image (orientations qui ne concordent pas) : l'affiche est supposée face au visiteur, au mur.
  const normaleMediane = pointMedian(recentes.map((m) => m.normale)).normalize()
  const concordantes = recentes.filter((m) => m.normale.angleTo(normaleMediane) < ECART_ORIENTATION_MAX)
  // Orientation lue gardée seulement si les trois quarts des lectures concordent (sinon la pose
  // basculerait d'une orientation à l'autre).
  const orientationLue = concordantes.length >= Math.max(LECTURES_POSE, recentes.length * 0.75)
  const proches = orientationLue ? concordantes : recentes
  const normale = orientationLue
    ? proches.reduce((s, m) => s.add(m.normale), new THREE.Vector3()).normalize()
    : proches.reduce((s, m) => s.sub(m.direction), new THREE.Vector3()).setY(0).normalize()
  let droite = proches.reduce((s, m) => s.add(m.droite), new THREE.Vector3())
  if (!orientationLue || Math.abs(normale.y) < 0.5) {
    // Affiche au mur : verticale exacte (normale horizontale, haut de l'affiche vers le haut).
    normale.setY(0).normalize()
    droite = new THREE.Vector3(0, 1, 0).cross(normale).normalize()
  } else droite.addScaledVector(normale, -droite.dot(normale)).normalize()
  const haut = normale.clone().cross(droite).normalize()

  // Centre du QR code et unités de la scène par mètre d'affiche, lecture par lecture puis médiane.
  const carre = carreQrSurAffiche(placement, g, modules)
  const centres: THREE.Vector3[] = []
  const unites: number[] = []
  for (const m of proches) {
    const distance = reference ? reference.clone().sub(m.origine).dot(m.direction) : m.distanceImprimee
    if (!(distance > 0)) continue
    centres.push(m.origine.clone().addScaledVector(m.direction, distance))
    unites.push((m.tailleAngulaire * distance) / carre.cote)
  }
  if (centres.length < LECTURES_POSE) return null
  const centreQr = reference ?? pointMedian(centres)
  const unite = unites.sort((a, b) => a - b)[Math.floor(unites.length / 2)]

  // Centre de l'affiche depuis le centre du QR code (x vers la droite, y vers le haut de l'affiche).
  const centre = centreQr
    .clone()
    .addScaledVector(droite, (g.imageL / 2 - carre.centreX) * unite)
    .addScaledVector(haut, (carre.centreY - g.imageH / 2) * unite)
  const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(droite, haut, normale))
  return {
    name: 'qr',
    type: 'PLANAR',
    position: { x: centre.x, y: centre.y, z: centre.z },
    rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
    scale: g.hauteurCible * unite,
  }
}

/** Le texte lu est bien le QR code de cette affiche (/a/<code>), et son nombre de modules. */
export function modulesQrAffiche(texte: string, code: string): number | null {
  try {
    const chemin = new URL(texte).pathname.replace(/\/$/, '')
    if (chemin !== `/a/${code}`) return null
    return nombreModules(texte)
  } catch {
    return null
  }
}
