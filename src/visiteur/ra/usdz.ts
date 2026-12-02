// Conversion GLB → USDZ dans le téléphone, pour AR Quick Look (iPhone). Chargé à la demande, seulement
// sur iOS (ra/quickLook.ts) : l'éditeur n'importe que le GLB, l'application crée le USDZ elle-même.
//
// Ce que fait la conversion :
//  - charge le GLB comme le reste de l'application (Meshopt, Draco, KTX2) ;
//  - fige les modèles animés à leur pose la plus « ouverte » : l'exportateur USDZ de Three.js ne sait pas
//    écrire les squelettes ni les animations, et une pose de repos (souvent en T) ou une première image
//    où le modèle est encore minuscule donneraient un mauvais résultat ;
//  - applique les réglages de l'atelier (rotation, ancrage au sol, hauteur) et la taille réelle en mètres ;
//  - remplace les matériaux non PBR par des matériaux standards (sinon l'exportateur les ignore) ;
//  - décompresse les textures KTX2 (le USDZ ne contient que du PNG).
import * as THREE from 'three'
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js'
import { decompress } from 'three/examples/jsm/utils/WebGLTextureUtils.js'
import { NOM_ANIMATION_COMBINEE } from '../../commun/constantes'
import type { Animation } from '../../commun/types'
import { chargerGlb, ModeleAnime } from './contenu3d'

/** Côté maximal des textures écrites dans le USDZ (mémoire d'un iPhone, taille du fichier). */
const TEXTURE_MAX_PX = 1024
/** Instants essayés dans l'animation pour choisir la pose figée. */
const ECHANTILLONS_POSE = 12

export async function glbVersUsdz(url: string, animation: Pick<Animation, 'clipIndice' | 'reglages3d'>, tailleM: number): Promise<Blob> {
  // Rendu WebGL minuscule : détection des formats KTX2 et décompression des textures. Libéré à la fin.
  const renderer = new THREE.WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false, alpha: true })
  renderer.setSize(1, 1, false)
  try {
    const gltf = await chargerGlb(url, renderer)
    figerPose(gltf.scene, gltf.animations, animation.clipIndice)
    rendreExportable(gltf.scene)

    // Réglages de l'atelier : ModeleAnime met le modèle à 1 unité, posé sur son socle (comme en RA).
    const modele = new ModeleAnime(gltf, { reglages3d: animation.reglages3d })
    const matrice = modele.matriceScene()
    const scene = gltf.scene
    scene.removeFromParent()
    scene.matrixAutoUpdate = true
    new THREE.Matrix4().makeScale(tailleM, tailleM, tailleM).multiply(matrice).decompose(scene.position, scene.quaternion, scene.scale)
    const racine = new THREE.Group()
    racine.add(scene)
    racine.updateMatrixWorld(true)
    // Quick Look pose le fichier sur le sol détecté : le socle du modèle doit être à 0, même si l'atelier
    // l'ancre par son centre (sinon la moitié du modèle serait sous le sol).
    const boite = new THREE.Box3().setFromObject(racine)
    if (!boite.isEmpty()) {
      scene.position.y -= boite.min.y
      racine.updateMatrixWorld(true)
    }

    const exportateur = new USDZExporter()
    // Textures KTX2 : décompressées par le rendu ci-dessus (setTextureUtils() de three, absent des types).
    exportateur.textureUtils = { decompress: (t: THREE.Texture) => decompress(t, TEXTURE_MAX_PX, renderer) }
    const donnees = await exportateur.parseAsync(racine, {
      quickLookCompatible: true,
      maxTextureSize: TEXTURE_MAX_PX,
      ar: { anchoring: { type: 'plane' }, planeAnchoring: { alignment: 'horizontal' } },
    })
    liberer(racine)
    return new Blob([donnees], { type: 'model/vnd.usdz+zip' })
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/**
 * Pose figée d'un modèle animé : les animations que jouerait la RA (clip choisi, animation combinée ou
 * toutes) sont parcourues et l'instant où le modèle est le plus grand est gardé ; les maillages animés
 * (os, formes) sont alors recopiés dans cette pose en maillages simples.
 */
export function figerPose(scene: THREE.Object3D, clips: THREE.AnimationClip[], clipIndice?: number) {
  if (clips.length) {
    const choisi = clipIndice !== undefined ? clips[clipIndice] : undefined
    const combinee = clips.find((c) => c.name === NOM_ANIMATION_COMBINEE)
    const aJouer = choisi ? [choisi] : combinee ? [combinee] : clips
    const melangeur = new THREE.AnimationMixer(scene)
    for (const c of aJouer) melangeur.clipAction(c).play()
    const duree = Math.max(...aJouer.map((c) => c.duration), 0)
    let meilleur = 0
    let meilleureTaille = -1
    for (let i = 0; i < ECHANTILLONS_POSE; i++) {
      const t = (duree * i) / ECHANTILLONS_POSE
      melangeur.setTime(t)
      scene.updateMatrixWorld(true)
      const taille = new THREE.Box3().setFromObject(scene, true).getSize(new THREE.Vector3()).length()
      if (taille > meilleureTaille + 1e-6) {
        meilleureTaille = taille
        meilleur = t
      }
    }
    melangeur.setTime(meilleur)
    scene.updateMatrixWorld(true)
    melangeur.stopAllAction()
    melangeur.uncacheRoot(scene)
  }

  const animes: THREE.Mesh[] = []
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh && ((o as THREE.SkinnedMesh).isSkinnedMesh || m.morphTargetInfluences?.some((v) => v !== 0))) animes.push(m)
  })
  for (const m of animes) {
    const source = m.geometry
    const n = source.getAttribute('position').count
    const positions = new Float32Array(n * 3)
    const v = new THREE.Vector3()
    // getVertexPosition applique les formes (morph targets) et les os : sommet dans le repère du maillage.
    for (let i = 0; i < n; i++) m.getVertexPosition(i, v).toArray(positions, i * 3)
    const geometrie = new THREE.BufferGeometry()
    geometrie.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    for (const nom of ['uv', 'uv1', 'color'] as const) {
      const a = source.getAttribute(nom)
      if (a) geometrie.setAttribute(nom, a)
    }
    if (source.index) geometrie.setIndex(source.index)
    for (const g of source.groups) geometrie.addGroup(g.start, g.count, g.materialIndex)
    geometrie.computeVertexNormals()
    const fige = new THREE.Mesh(geometrie, m.material)
    fige.name = m.name
    // Sommets calculés dans le repère du maillage (matrice de liaison des os déjà retirée) : même place.
    m.matrix.decompose(fige.position, fige.quaternion, fige.scale)
    m.parent?.add(fige)
    m.removeFromParent()
  }
  scene.updateMatrixWorld(true)
}

/** Matériaux lisibles par l'exportateur (MeshStandardMaterial) ; objets sans maillage visibles. */
function rendreExportable(scene: THREE.Object3D) {
  const convertis = new Map<THREE.Material, THREE.MeshStandardMaterial>()
  const convertir = (mat: THREE.Material): THREE.Material => {
    if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) return mat
    let std = convertis.get(mat)
    if (!std) {
      const src = mat as THREE.MeshBasicMaterial & Partial<THREE.MeshPhongMaterial>
      std = new THREE.MeshStandardMaterial({
        name: mat.name,
        color: src.color?.clone() ?? new THREE.Color(0xffffff),
        map: src.map ?? null,
        normalMap: src.normalMap ?? null,
        emissive: src.emissive?.clone() ?? new THREE.Color(0),
        emissiveMap: src.emissiveMap ?? null,
        alphaMap: src.alphaMap ?? null,
        transparent: mat.transparent,
        opacity: mat.opacity,
        alphaTest: mat.alphaTest,
        side: mat.side,
        roughness: 0.8,
        metalness: 0,
      })
      convertis.set(mat, std)
    }
    return std
  }
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map(convertir) : convertir(m.material)
  })
}

function liberer(racine: THREE.Object3D) {
  racine.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    m.geometry.dispose()
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const valeur of Object.values(mat)) if (valeur instanceof THREE.Texture) valeur.dispose()
      mat.dispose()
    }
  })
}
