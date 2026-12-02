// Contenu 3D des animations, en Three.js : chargement du modèle GLB, lecture des animations intégrées
// et calcul de la pose dans l'espace (devant ou au-dessus de l'affiche, devant le visiteur, ou cadré en
// entier devant lui pour un spectacle déclenché dans sa zone). Utilisé avec les moteurs de RA (8th Wall,
// WebXR) et dans l'aperçu simulé.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { NOM_ANIMATION_COMBINEE, RAYON_AFFICHE_M, REGLAGE_AFFICHE_RA_DEFAUT, reglagesComplets } from '../../commun/constantes'
import { geometrieAffiche } from '../../commun/impression'
import type { Animation, Reglages3D } from '../../commun/types'
import type { DetailCible } from './moteur'

/**
 * Charge un modèle GLB : géométrie compressée Meshopt ou Draco et textures KTX2 acceptées
 * (décodeurs servis par l'application, voir vite.config.ts : rien n'est chargé depuis un autre site).
 */
export async function chargerGlb(url: string, renderer: THREE.WebGLRenderer): Promise<GLTF> {
  const base = import.meta.env.BASE_URL
  const draco = new DRACOLoader().setDecoderPath(`${base}draco/`)
  const ktx2 = new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(renderer)
  const chargeur = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder)
  try {
    return await chargeur.loadAsync(url)
  } finally {
    draco.dispose()
    ktx2.dispose()
  }
}

export interface Eclairage {
  /** Intensité relative (réglage « luminosité » du modèle, 1 = normale). */
  regler(luminosite: number): void
  /**
   * Ombre portée (option `ombres`) : le soleil et un sol invisible qui ne montre que l'ombre suivent le
   * modèle. `base` : socle du modèle, `taille` : sa plus grande dimension, `solY` : hauteur du sol réel.
   */
  suivre(base: THREE.Vector3, taille: number, solY: number): void
  /** Plus d'ombre (modèle caché). */
  masquerOmbre(): void
  liberer(): void
}

const INTENSITE_SOLEIL = 1.4
/** Direction d'où vient le soleil (haut, légèrement de côté) : ombre courte et lisible au pied du modèle. */
const DIRECTION_SOLEIL = new THREE.Vector3(1, 3, 2).normalize()

/**
 * Éclairage de la scène : une seule lumière et un environnement neutre (matériaux PBR). Avec `ombres`
 * (réalité augmentée), le modèle projette son ombre sur le sol réel : il paraît posé dans le décor
 * au lieu de flotter devant l'image (retours : « pas d'effet de perspective »).
 */
export function eclairer(scene: THREE.Scene, renderer: THREE.WebGLRenderer, { ombres = false }: { ombres?: boolean } = {}): Eclairage {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const environnement = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  scene.environment = environnement
  const soleil = new THREE.DirectionalLight(0xffffff, INTENSITE_SOLEIL)
  soleil.position.copy(DIRECTION_SOLEIL)
  scene.add(soleil)
  let sol: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial> | null = null
  if (ombres) {
    renderer.shadowMap.enabled = true
    // PCFSoftShadowMap est dépréciée depuis three r183 (remplacée d'office par PCFShadowMap, avec un avertissement).
    renderer.shadowMap.type = THREE.PCFShadowMap
    soleil.castShadow = true
    soleil.shadow.mapSize.set(1024, 1024)
    soleil.shadow.bias = -0.0005
    soleil.shadow.normalBias = 0.02
    scene.add(soleil.target)
    // Sol transparent : seule l'ombre du modèle s'y dessine, par-dessus l'image de la caméra.
    sol = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.35 }))
    sol.rotation.x = -Math.PI / 2
    sol.receiveShadow = true
    sol.visible = false
    scene.add(sol)
  }
  return {
    regler(luminosite) {
      soleil.intensity = INTENSITE_SOLEIL * luminosite
      scene.environmentIntensity = luminosite
    },
    suivre(base, taille, solY) {
      if (!sol) return
      const hauteur = Math.max(0, base.y - solY)
      const portee = Math.max(2, taille * 2 + hauteur * 0.8)
      sol.visible = true
      sol.position.set(base.x, solY + 0.01, base.z)
      sol.scale.set(portee * 2, portee * 2, 1)
      soleil.target.position.set(base.x, solY, base.z)
      soleil.position.set(base.x, solY, base.z).addScaledVector(DIRECTION_SOLEIL, taille * 3 + hauteur + 5)
      const camera = soleil.shadow.camera
      camera.left = camera.bottom = -portee
      camera.right = camera.top = portee
      camera.near = 0.1
      camera.far = taille * 6 + hauteur * 2 + 20
      camera.updateProjectionMatrix()
    },
    masquerOmbre() {
      if (sol) sol.visible = false
    },
    liberer() {
      scene.remove(soleil, soleil.target)
      if (sol) {
        scene.remove(sol)
        sol.geometry.dispose()
        sol.material.dispose()
      }
      soleil.shadow.map?.dispose()
      if (scene.environment === environnement) scene.environment = null
      environnement.dispose()
    },
  }
}

const DUREE_APPARITION_S = 0.8

// Réglages complets d'un modèle (valeurs par défaut pour les champs absents) : définis avec les
// constantes, sans Three.js, pour les panneaux du back-office.
export { reglagesComplets }

/**
 * Modèle de l'animation prêt à poser dans la scène. Hiérarchie :
 * racine (pose dans l'espace) › apparition (effet d'apparition) › reglage (décalage vertical de
 * l'atelier 3D) › orientation (rotation de l'atelier, ramenée à 1 unité) › scène du fichier GLB.
 * Le modèle, une fois tourné, mesure 1 unité pour sa plus grande dimension, centré, socle (ou centre)
 * à y = 0 ; `racine` reçoit la pose (échelle = taille voulue). `tailleReelle` garde les dimensions du
 * fichier (mètres) au lieu de les ramener à 1 : utilisé par l'atelier 3D.
 */
/**
 * Clips jouables ensemble sans se contredire. Quand plusieurs animations pilotent la même propriété du
 * même nœud (un squelette avec « Marche » et « Repos », ou l'animation combinée qui les réunit),
 * Three.js fait chaque image la moyenne des deux poses : le modèle tremble et saute à chaque boucle.
 * Chaque propriété n'est gardée que dans la première animation qui la pilote.
 */
export function clipsSansConflit(clips: THREE.AnimationClip[]): THREE.AnimationClip[] {
  const pilotees = new Set<string>()
  const resultat: THREE.AnimationClip[] = []
  for (const clip of clips) {
    const pistes = clip.tracks.filter((p) => !pilotees.has(p.name))
    for (const p of pistes) pilotees.add(p.name)
    if (!pistes.length) continue
    resultat.push(pistes.length === clip.tracks.length ? clip : new THREE.AnimationClip(clip.name, clip.duration, pistes, clip.blendMode))
  }
  return resultat
}

export class ModeleAnime {
  readonly racine = new THREE.Group()
  private readonly apparition = new THREE.Group()
  private readonly reglage = new THREE.Group()
  private readonly orientation = new THREE.Group()
  private readonly melangeur: THREE.AnimationMixer | null = null
  private actions: THREE.AnimationAction[] = []
  /** Clip choisi par l'éditeur (undefined : animations fusionnées) et lecture (en boucle ou une fois). */
  private readonly clipChoisi: number | undefined
  private readonly uneFois: boolean
  /** Animations fusionnées désactivées en cours (clé de comparaison, pour l'atelier en direct). */
  private clipsInactifs = ''
  private progression = 0
  private readonly gltf: GLTF
  private readonly tailleReelle: boolean
  private reglages: Reglages3D

  constructor(gltf: GLTF, animation: Partial<Pick<Animation, 'clipIndice' | 'lecture' | 'reglages3d'>>, options: { tailleReelle?: boolean } = {}) {
    this.gltf = gltf
    this.tailleReelle = !!options.tailleReelle
    const objet = gltf.scene
    objet.traverse((o) => {
      o.frustumCulled = false // modèles animés : la boîte englobante de repos ne suit pas les os
      const m = o as THREE.Mesh
      if (m.isMesh) m.castShadow = m.receiveShadow = false
    })
    this.orientation.add(objet)
    this.reglage.add(this.orientation)
    this.apparition.add(this.reglage)
    this.racine.add(this.apparition)
    this.racine.visible = false
    this.reglages = reglagesComplets(animation.reglages3d)
    this.clipChoisi = animation.clipIndice
    this.uneFois = animation.lecture === 'UNE_FOIS'
    if (gltf.animations.length) this.melangeur = new THREE.AnimationMixer(objet)
    this.appliquerReglages(this.reglages)
  }

  /**
   * Actions à jouer : le clip choisi par l'éditeur ; sinon toutes les animations ensemble (l'animation
   * combinée ajoutée par l'API pour <model-viewer> les contient déjà : on la joue seule si elle est
   * présente), moins celles que l'éditeur a désactivées dans l'atelier (chacune jouée alors à part).
   */
  private preparerActions() {
    const melangeur = this.melangeur
    if (!melangeur) return
    const inactifs = this.clipChoisi === undefined ? (this.reglages.clipsInactifs ?? []) : []
    const cle = inactifs.join(',')
    if (this.actions.length && cle === this.clipsInactifs) return
    this.clipsInactifs = cle
    const enCours = this.racine.visible
    melangeur.stopAllAction()
    const clips = this.gltf.animations
    const choisi = this.clipChoisi !== undefined ? clips[this.clipChoisi] : undefined
    const combinee = clips.find((c) => c.name === NOM_ANIMATION_COMBINEE)
    const actives = clips.filter((c, i) => c.name !== NOM_ANIMATION_COMBINEE && !inactifs.includes(i))
    const aJouer = choisi ? [choisi] : inactifs.length ? actives : combinee ? [combinee] : clips
    this.actions = clipsSansConflit(aJouer).map((clip) => {
      const action = melangeur.clipAction(clip)
      if (this.uneFois) {
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = true
      }
      return action
    })
    if (enCours) for (const a of this.actions) a.reset().play()
  }

  /**
   * Applique les réglages de l'atelier 3D : rotation, mise à l'échelle 1 unité (ou taille réelle),
   * ancrage au sol ou au centre, décalage vertical, échelle et vitesse. Utilisable en direct (atelier).
   */
  appliquerReglages(r: Reglages3D) {
    this.reglages = r
    const deg = Math.PI / 180
    // Rotation, puis mesure du modèle tourné (sans la mise à l'échelle précédente).
    this.orientation.rotation.set(r.rotation.x * deg, r.rotation.y * deg, r.rotation.z * deg)
    this.orientation.position.set(0, 0, 0)
    this.orientation.scale.setScalar(1)
    this.racine.updateMatrixWorld(true)
    const boite = new THREE.Box3().setFromObject(this.gltf.scene)
    // setFromObject mesure dans le repère du monde : on retire la pose des groupes parents.
    const inverse = this.orientation.parent ? new THREE.Matrix4().copy(this.orientation.parent.matrixWorld).invert() : new THREE.Matrix4()
    boite.applyMatrix4(inverse)
    const taille = boite.getSize(new THREE.Vector3())
    const centre = boite.getCenter(new THREE.Vector3())
    const e = this.tailleReelle ? 1 : 1 / Math.max(taille.x, taille.y, taille.z, 1e-3)
    this.orientation.scale.setScalar(e)
    this.orientation.position.set(-centre.x * e, -(r.ancrage === 'sol' ? boite.min.y : centre.y) * e, -centre.z * e)
    const reference = this.tailleReelle ? Math.max(taille.x, taille.y, taille.z) : 1
    this.reglage.position.set(0, r.hauteur * reference, 0)
    if (this.melangeur) this.melangeur.timeScale = r.vitesse
    this.preparerActions()
  }

  /** Dimensions du modèle tel qu'affiché (largeur x, hauteur y, profondeur z), sans la pose ni l'apparition. */
  dimensions(): THREE.Vector3 {
    this.racine.updateMatrixWorld(true)
    const boite = new THREE.Box3().setFromObject(this.orientation)
    const inverse = new THREE.Matrix4().copy(this.apparition.matrixWorld).invert()
    return boite.applyMatrix4(inverse).getSize(new THREE.Vector3())
  }

  /**
   * Boîte englobante dans le repère du monde, pose de `racine` comprise mais sans l'effet d'apparition
   * (le modèle mesuré à sa taille finale) : cadrage de la caméra de l'atelier 3D.
   */
  boiteMonde(): THREE.Box3 {
    const e = this.apparition.scale.x
    this.apparition.scale.setScalar(1)
    this.racine.updateMatrixWorld(true)
    const boite = new THREE.Box3().setFromObject(this.orientation)
    this.apparition.scale.setScalar(e)
    this.racine.updateMatrixWorld(true)
    return boite
  }

  /**
   * Boîte englobante du modèle dans le repère de `racine`, à l'échelle 1 (réglages de l'atelier compris,
   * sans la pose ni l'effet d'apparition) : cadrage du spectacle devant le visiteur (poseCadree).
   */
  boiteUnite(): THREE.Box3 {
    const { position, quaternion, scale } = this.racine
    const sauvegarde = { position: position.clone(), quaternion: quaternion.clone(), echelle: scale.x, apparition: this.apparition.scale.x }
    position.set(0, 0, 0)
    quaternion.identity()
    scale.setScalar(1)
    this.apparition.scale.setScalar(1)
    this.racine.updateMatrixWorld(true)
    const boite = new THREE.Box3().setFromObject(this.orientation)
    if (this.racine.parent) boite.applyMatrix4(new THREE.Matrix4().copy(this.racine.parent.matrixWorld).invert())
    position.copy(sauvegarde.position)
    quaternion.copy(sauvegarde.quaternion)
    scale.setScalar(sauvegarde.echelle)
    this.apparition.scale.setScalar(sauvegarde.apparition)
    this.racine.updateMatrixWorld(true)
    // Modèle sans géométrie mesurable : cube d'une unité posé au sol.
    return boite.isEmpty() ? BOITE_UNITE.clone() : boite
  }

  /**
   * Place de la scène du fichier GLB dans le repère du parent de `racine` (pose, réglages de l'atelier
   * et mise à l'échelle comprises, sans l'effet d'apparition) : studio d'assemblage, qui réunit plusieurs
   * fichiers en un seul en gardant ce que l'on voit.
   */
  matriceScene(): THREE.Matrix4 {
    const e = this.apparition.scale.x
    this.apparition.scale.setScalar(1)
    this.racine.updateMatrixWorld(true)
    const parent = this.racine.parent ? new THREE.Matrix4().copy(this.racine.parent.matrixWorld).invert() : new THREE.Matrix4()
    const m = parent.multiply(this.gltf.scene.matrixWorld)
    this.apparition.scale.setScalar(e)
    this.racine.updateMatrixWorld(true)
    return m
  }

  /** Noms des animations intégrées au fichier. */
  get clips(): string[] {
    return this.gltf.animations.map((c) => c.name)
  }

  /** Joue un clip précis (indice), ou tous les clips (null) ; utilisé par l'atelier 3D. */
  choisirClip(indice: number | null) {
    if (!this.melangeur) return
    this.melangeur.stopAllAction()
    const clips = this.gltf.animations
    const aJouer = indice === null ? clips.filter((c) => c.name !== NOM_ANIMATION_COMBINEE) : [clips[indice]].filter(Boolean)
    this.actions = clipsSansConflit(aJouer).map((c) => this.melangeur!.clipAction(c))
    if (this.racine.visible) for (const a of this.actions) a.reset().play()
  }

  /** Pause ou reprise des animations. */
  pause(enPause: boolean) {
    for (const a of this.actions) a.paused = enPause
  }

  get luminosite() {
    return this.reglages.luminosite
  }

  /** Fait apparaître le modèle (il grandit en 0,8 s) et joue son animation depuis le début. */
  lancer() {
    this.racine.visible = true
    this.progression = 0
    for (const a of this.actions) {
      a.reset()
      a.play()
    }
  }

  masquer() {
    this.racine.visible = false
    for (const a of this.actions) a.stop()
  }

  get visible() {
    return this.racine.visible
  }

  mettreAJour(dt: number) {
    if (!this.racine.visible) return
    this.progression = Math.min(1, this.progression + dt / DUREE_APPARITION_S)
    const e = 1 - (1 - this.progression) ** 3
    this.apparition.scale.setScalar(Math.max(0.001, e))
    this.melangeur?.update(dt)
  }

  liberer() {
    this.melangeur?.stopAllAction()
    this.racine.removeFromParent()
    this.gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      m.geometry.dispose()
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        for (const valeur of Object.values(mat)) if (valeur instanceof THREE.Texture) valeur.dispose()
        mat.dispose()
      }
    })
  }
}

// ------------------------------------------------------------------ poses dans l'espace

export interface Pose {
  position: THREE.Vector3
  rotation: THREE.Quaternion
  /** Taille du modèle (plus grande dimension) en unités de la scène, proches du mètre. */
  taille: number
}

/** Réglage de l'animation d'affiche (choisi par le partenaire, section 5.3). */
export interface ReglageAffiche {
  position: 'devant' | 'dessus'
  /** Taille du modèle par rapport à la hauteur de l'affiche. */
  taille: number
  /** Déplacement en mètres depuis la position de départ (x droite, y haut, z vers le visiteur), 3 m au plus. */
  decalage?: { x: number; y: number; z: number }
}

/** Hauteur réelle de la cible d'une affiche A3 : échelle des déplacements quand l'affiche est inconnue. */
const HAUTEUR_CIBLE_A3_M = geometrieAffiche('A3').hauteurCible

export const REGLAGE_AFFICHE_DEFAUT: ReglageAffiche = { ...REGLAGE_AFFICHE_RA_DEFAUT }

/** Espace entre l'affiche et l'arrière du modèle posé devant elle, en hauteurs d'affiche. */
export const ECART_DEVANT_AFFICHE = 0.08

const HAUT = new THREE.Vector3(0, 1, 0)

/** Modèle debout (axe vertical du monde), sa face avant (+Z) tournée vers `avant`. */
function debout(avant: THREE.Vector3): THREE.Quaternion {
  return new THREE.Quaternion().setFromAxisAngle(HAUT, Math.atan2(avant.x, avant.z))
}

/**
 * Pose de l'animation à partir d'une cible reconnue. Dans le repère de la cible, l'image est dans le
 * plan XY (+Y vers le haut de l'image, +Z vers le visiteur) et mesure 1 unité de haut, soit `scale`
 * unités de la scène. Le modèle reste debout même si l'affiche est penchée. `hauteurCibleM` : hauteur
 * réelle de la cible imprimée (geometrieAffiche), qui convertit le déplacement en mètres en unités de la scène.
 */
export function poseSurCible(d: DetailCible, reglage: ReglageAffiche, hauteurCibleM = HAUTEUR_CIBLE_A3_M): Pose {
  const centre = new THREE.Vector3(d.position.x, d.position.y, d.position.z)
  const q = new THREE.Quaternion(d.rotation.x, d.rotation.y, d.rotation.z, d.rotation.w)
  const normale = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
  const hautImage = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
  const taille = d.scale * reglage.taille
  // Face avant tournée vers l'avant de l'affiche ; affiche posée à plat : vers le bas de l'image (le visiteur).
  const avant = normale.clone().setY(0)
  if (avant.lengthSq() < 0.05) avant.copy(hautImage).negate().setY(0)
  avant.normalize()
  const position =
    reglage.position === 'dessus'
      ? // Socle sur le bord haut de l'image, légèrement en avant.
        centre.addScaledVector(hautImage, 0.5 * d.scale).addScaledVector(normale, 0.1 * d.scale)
      : // Devant l'affiche, centré sur elle. Le modèle (plus grande dimension = `taille`) est posé tout entier
        // en avant du plan de l'affiche : à 0,35 hauteur d'affiche seulement, un modèle aussi profond que haut
        // y restait à moitié enfoncé et semblait collé sur l'affiche, pas devant (audit du 01/12).
        centre.addScaledVector(normale, ECART_DEVANT_AFFICHE * d.scale + taille / 2).addScaledVector(HAUT, -taille / 2)
  // Déplacement choisi par l'éditeur (mètres), dans le rayon de 3 m autour de l'affiche (BNF-05) :
  // à droite et vers le visiteur dans le plan horizontal, vers le haut à la verticale.
  const dec = reglage.decalage
  if (dec) {
    const longueur = Math.hypot(dec.x, dec.y, dec.z)
    const k = (d.scale / hauteurCibleM) * (longueur > RAYON_AFFICHE_M ? RAYON_AFFICHE_M / longueur : 1)
    const droite = HAUT.clone().cross(avant)
    position.addScaledVector(droite, dec.x * k).addScaledVector(HAUT, dec.y * k).addScaledVector(avant, dec.z * k)
  }
  return { position, rotation: debout(avant), taille }
}

/** Direction horizontale du regard de la caméra. */
function regardHorizontal(camera: THREE.Camera): THREE.Vector3 {
  const v = camera.getWorldDirection(new THREE.Vector3()).setY(0)
  return v.lengthSq() < 1e-6 ? new THREE.Vector3(0, 0, -1) : v.normalize()
}

/** Hauteur de la caméra au-dessus du sol au démarrage du suivi (origine du repère SLAM, voir SceneRA). */
const HAUTEUR_REGARD_M = 1.6

/**
 * Pose devant le visiteur, au centre de ce que vise la caméra (affiche non reconnue, « Afficher
 * l'animation devant moi ») : le modèle est debout, face à lui, à la distance où il tient en entier dans
 * l'image, puis reste à cette place dans le décor (il grandit quand on s'approche, on peut en faire le
 * tour). Avant, il était posé au sol à 1,8 m : téléphone tenu vers un mur, il restait sous l'image.
 * `boite` : boîte du modèle à l'échelle 1 (ModeleAnime.boiteUnite), pour centrer le modèle lui-même.
 */
export function poseDevant(camera: THREE.Camera, taille = 1, boite: THREE.Box3 = BOITE_UNITE): Pose {
  const regard = regardHorizontal(camera)
  const visee = camera.getWorldDirection(new THREE.Vector3())
  // Champ réel de la caméra, lu dans sa matrice de projection (le moteur la règle sans mettre fov à jour).
  const p = camera.projectionMatrix.elements
  const tanV = p[5] > 0 ? 1 / p[5] : Math.tan(Math.PI / 6)
  const tanH = p[0] > 0 ? 1 / p[0] : tanV * 0.75
  const dimensions = boite.getSize(new THREE.Vector3()).multiplyScalar(taille)
  // Le modèle occupe au plus 60 % de la hauteur et de la largeur de l'image.
  const distance = Math.max(1.2, dimensions.y / (2 * tanV * 0.6), Math.max(dimensions.x, dimensions.z) / (2 * tanH * 0.6))
  const rotation = debout(regard.clone().negate())
  // Centre de la boîte du modèle sur la ligne de visée.
  const centreModele = boite.getCenter(new THREE.Vector3()).multiplyScalar(taille).applyQuaternion(rotation)
  const position = camera.getWorldPosition(new THREE.Vector3()).addScaledVector(visee, distance).sub(centreModele)
  return { position, rotation, taille }
}

/** Champ de vue réellement visible à l'écran : demi-angles vertical et horizontal, en degrés. */
export interface ChampVue {
  demiV: number
  demiH: number
}

/** Champ d'un objectif de téléphone tenu en portrait, quand la caméra ne l'indique pas encore. */
export const CHAMP_PAR_DEFAUT: ChampVue = { demiV: 30, demiH: 23 }

/** Part du champ que le spectacle occupe au plus : il reste entier à l'image, avec une marge. */
const PART_CHAMP_CADRAGE = 0.8
/** Distance minimale (m) entre le visiteur et la face avant du spectacle. */
const DISTANCE_CADRAGE_MIN_M = 2.5
/**
 * Un spectacle réglé en hauteur s'éloigne au plus de moitié en plus que posé au sol ; au-delà, son socle
 * est abaissé pour qu'il reste entier à l'image (et pas minuscule au loin).
 */
const ELOIGNEMENT_HAUTEUR_MAX = 1.5

/**
 * Pose d'un spectacle déclenché dans la zone du lieu : droit devant le visiteur (direction où il regarde),
 * debout, face à lui, socle à `hauteurM` au-dessus du sol, à la distance où il tient en entier dans le
 * champ de la caméra. Aucune position GPS ni boussole : il apparaît toujours à l'image, puis le suivi de
 * l'environnement (SLAM) le garde à sa place dans le décor quand le visiteur bouge.
 * `boite` : boîte du modèle à l'échelle 1 (ModeleAnime.boiteUnite), un cube d'une unité s'il n'est pas chargé.
 */
export function poseCadree(
  camera: { position: THREE.Vector3; regard: THREE.Vector3 },
  champ: ChampVue,
  boite: THREE.Box3,
  { tailleM, hauteurM = 0, solY = camera.position.y - HAUTEUR_REGARD_M }: { tailleM: number; hauteurM?: number; solY?: number },
): Pose & { solY: number } {
  const rad = Math.PI / 180
  const tV = Math.tan(Math.max(5, champ.demiV) * rad) * PART_CHAMP_CADRAGE
  const tH = Math.tan(Math.max(5, champ.demiH) * rad) * PART_CHAMP_CADRAGE
  const s = Math.max(0.01, tailleM)
  const demiLargeur = Math.max(Math.abs(boite.min.x), Math.abs(boite.max.x)) * s
  const demiProfondeur = Math.max(Math.abs(boite.min.z), Math.abs(boite.max.z)) * s
  const [bas, haut] = [boite.min.y * s, boite.max.y * s]
  const yCamera = camera.position.y - solY
  // Distance de la face avant à laquelle le spectacle, socle à `h` du sol, tient entier dans le champ
  // (caméra tenue à l'horizontale) : largeur, sommet et bas du modèle.
  const distance = (h: number) => Math.max(DISTANCE_CADRAGE_MIN_M, demiLargeur / tH, (h + haut - yCamera) / tV, (yCamera - h - bas) / tV)
  const auSol = distance(0)
  let hauteur = Math.max(0, hauteurM)
  let avant = distance(hauteur)
  if (avant > auSol * ELOIGNEMENT_HAUTEUR_MAX) {
    avant = auSol * ELOIGNEMENT_HAUTEUR_MAX
    hauteur = Math.max(0, Math.min(hauteur, avant * tV + yCamera - haut))
  }
  const regard = camera.regard.clone().setY(0)
  if (regard.lengthSq() < 1e-6) regard.set(0, 0, -1)
  regard.normalize()
  const position = camera.position.clone().addScaledVector(regard, avant + demiProfondeur)
  position.y = solY + hauteur
  return { position, rotation: debout(regard.clone().negate()), taille: s, solY }
}

/** Boîte d'un cube d'une unité posé au sol : cadrage prudent tant que le modèle n'est pas chargé. */
export const BOITE_UNITE = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))

/** Applique une pose, d'un coup ou en douceur (recalage sur la cible, sans à-coup). */
export function appliquerPose(objet: THREE.Object3D, pose: Pose, lissage = 1) {
  objet.position.lerp(pose.position, lissage)
  objet.quaternion.slerp(pose.rotation, lissage)
  const s = THREE.MathUtils.lerp(objet.scale.x, pose.taille, lissage)
  objet.scale.setScalar(s)
}
