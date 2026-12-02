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
import type { Pose } from './contenu3d'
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

/**
 * Pose de l'affiche (même forme qu'une cible reconnue par 8th Wall : centre, orientation, hauteur de la
 * cible en unités de la scène) à partir des coins de son QR code. `distanceMesuree` : distance réelle du
 * centre du QR code (test de collision du SLAM), sinon la taille imprimée de l'affiche fixe la distance.
 * Renvoie null si les coins ne forment pas un carré vu de face plausible.
 */
export function poseAfficheParQr(
  coins: [number, number][],
  vue: VueCamera,
  placement: PlacementQr,
  g: GeometrieAffiche,
  modules: number,
  distanceMesuree?: (centre: [number, number]) => number | null,
): DetailCible | null {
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
  const normale = droite.clone().cross(bas.clone().negate()).normalize()
  const haut = normale.clone().cross(droite).normalize()
  const centreQr = q.reduce((s, x) => s.add(x), new THREE.Vector3()).multiplyScalar(0.25)
  // Face imprimée tournée vers la caméra, sinon les coins sont dans le désordre.
  if (normale.dot(centreQr) >= 0) return null

  const carre = carreQrSurAffiche(placement, g, modules)
  // Échelle : distance mesurée par le SLAM si elle est plausible (affiche projetée, agrandie…),
  // sinon taille imprimée du QR code (unités de la scène proches du mètre).
  let k = carre.cote / coteMoyen
  const centreImage: [number, number] = [(coins[0][0] + coins[2][0]) / 2, (coins[0][1] + coins[2][1]) / 2]
  const mesuree = distanceMesuree?.(centreImage)
  if (mesuree) {
    const kMesure = mesuree / centreQr.length()
    if (kMesure / k > 0.25 && kMesure / k < 8) k = kMesure
  }
  const unite = (coteMoyen * k) / carre.cote // unités de la scène par mètre d'affiche

  // Centre de l'affiche depuis le centre du QR code (x vers la droite, y vers le haut de l'affiche).
  const dx = (g.imageL / 2 - carre.centreX) * unite
  const dy = (carre.centreY - g.imageH / 2) * unite
  const centre = centreQr.multiplyScalar(k).add(vue.position).addScaledVector(droite, dx).addScaledVector(haut, dy)
  const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(droite, haut, normale))
  return {
    name: 'qr',
    type: 'PLANAR',
    position: { x: centre.x, y: centre.y, z: centre.z },
    rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
    scale: g.hauteurCible * unite,
  }
}

/** Lectures concordantes exigées avant de poser l'animation sur le QR code. */
export const LECTURES_CONCORDANTES = 4
/** Écart toléré entre deux lectures, en part de la taille du modèle. */
const TOLERANCE_LECTURES = 0.12

/**
 * Pose stable tirée des dernières lectures du QR code : chaque lecture est un peu bruitée (coins à un
 * pixel près, distance du SLAM), et recaler le modèle à chacune le faisait trembler. On attend
 * LECTURES_CONCORDANTES lectures proches de leur médiane, puis on pose leur moyenne une seule fois.
 * Renvoie null tant que les lectures ne concordent pas.
 */
export function poseConcordante(lectures: Pose[]): Pose | null {
  const recentes = lectures.slice(-8)
  if (recentes.length < LECTURES_CONCORDANTES) return null
  const mediane = (f: (p: Pose) => number) => {
    const v = recentes.map(f).sort((a, b) => a - b)
    return v[Math.floor(v.length / 2)]
  }
  const centre = new THREE.Vector3(mediane((p) => p.position.x), mediane((p) => p.position.y), mediane((p) => p.position.z))
  const taille = mediane((p) => p.taille)
  const proches = recentes.filter(
    (p) => p.position.distanceTo(centre) < TOLERANCE_LECTURES * taille && Math.abs(p.taille - taille) < TOLERANCE_LECTURES * taille,
  )
  if (proches.length < LECTURES_CONCORDANTES) return null
  const position = proches.reduce((s, p) => s.add(p.position), new THREE.Vector3()).divideScalar(proches.length)
  // Moyenne des orientations (rotations autour de la verticale, très proches) : somme normalisée.
  const ref = proches[0].rotation
  const somme = new THREE.Vector4()
  for (const { rotation: q } of proches) {
    const s = q.dot(ref) < 0 ? -1 : 1
    somme.x += q.x * s
    somme.y += q.y * s
    somme.z += q.z * s
    somme.w += q.w * s
  }
  somme.normalize()
  return {
    position,
    rotation: new THREE.Quaternion(somme.x, somme.y, somme.z, somme.w),
    taille: proches.reduce((s, p) => s + p.taille, 0) / proches.length,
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
