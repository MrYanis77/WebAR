// Aperçu simulé, sans moteur de réalité augmentée : ordinateur (le SLAM de 8th Wall ne fonctionne que sur
// smartphone), caméra refusée ou démonstration. Le modèle de l'animation est rendu avec Three.js au
// centre de l'écran, par-dessus la webcam ou le visuel du lieu, et tourne lentement.
// Avec `ancrage` (smartphone sans moteur de RA, visiteur dans la zone du spectacle) : le modèle apparaît
// droit devant le visiteur, cadré en entier, puis reste dans cette direction quand il tourne le téléphone
// (la caméra Three.js suit la boussole et l'inclinaison : rotation seule, sans SLAM). Sans boussole, il
// reste affiché au centre de l'image : il n'est jamais masqué.
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useLangue } from '../../commun/i18n'
import type { Animation } from '../../commun/types'
import { chargerGlb, eclairer, ModeleAnime, poseCadree, type ChampVue } from '../ra/contenu3d'
import { suivreOrientation } from '../ra/boussole'
import type { CoteDirection } from './SceneRA'

/** Champ de vue de l'objectif principal d'un téléphone, le long du grand côté de l'image (degrés). */
const CHAMP_GRAND_COTE_DEG = 66
/** Hauteur de la caméra (le téléphone tenu par le visiteur) au-dessus du sol (m). */
const HAUTEUR_CAMERA_M = 1.6
/** Sans mesure de la boussole passé ce délai, le modèle est affiché au centre de l'image. */
const DELAI_BOUSSOLE_MS = 1500

/** Spectacle accroché devant le visiteur (smartphone sans moteur de RA). */
export interface AncrageSimule {
  /** Plus grande dimension du modèle et hauteur de son socle au-dessus du sol (m), réglées dans l'atelier. */
  tailleM: number
  hauteurM: number
  /** Image de la caméra (affichée en entier, centrée) : le champ de la vue 3D est calé dessus. */
  video: HTMLVideoElement | null
  /** Agrandissement de l'image de la caméra choisi par le visiteur. */
  zoom: number
}

/** centre : modèle cadré au milieu de la vue (prévisualisation de la fiche du lieu, sans caméra). */
export default function ModeleSimule({
  animation,
  cycle,
  centre = false,
  ancrage,
  onDirection,
}: {
  animation: Animation
  cycle: number
  centre?: boolean
  ancrage?: AncrageSimule
  /** Spectacle accroché hors du champ : de quel côté tourner le téléphone (null : il est à l'image). */
  onDirection?: (cote: CoteDirection | null) => void
}) {
  const { t } = useLangue()
  const conteneur = useRef<HTMLDivElement>(null)
  const [erreur, setErreur] = useState(false)
  const ancrageRef = useRef(ancrage)
  ancrageRef.current = ancrage
  const directionRef = useRef(onDirection)
  directionRef.current = onDirection
  const accroche = ancrage !== undefined

  useEffect(() => {
    const el = conteneur.current
    if (!el || !animation.modeleUrl) return
    setErreur(false)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }) // image gardée : photo
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    renderer.setSize(el.clientWidth, el.clientHeight)
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / Math.max(1, el.clientHeight), 0.05, accroche ? 5000 : 100)
    camera.rotation.order = 'YXZ'
    /** Vue centrée (aperçu, ou spectacle sans boussole) : le modèle tourne lentement au milieu de l'image. */
    const vueCentree = () => {
      camera.position.set(0, 0.55, 3.2)
      camera.fov = 45
      camera.updateProjectionMatrix()
      camera.lookAt(0, 0.5, 0)
    }
    vueCentree()
    // Orientation du téléphone (lissée à chaque image) : cap et inclinaison de la caméra arrière.
    let orientation: { cap: number; inclinaison: number } | null = null
    const vue = { cap: 0, inclinaison: 0, pret: false }
    const arreterOrientation = accroche ? suivreOrientation((o) => (orientation = o)) : () => {}
    const eclairage = eclairer(scene, renderer)
    let modele: ModeleAnime | null = null
    let annule = false
    /** Spectacle accroché : cap auquel il a été posé (null : pas encore posé, ou affiché au centre). */
    let capPose: number | null = null
    let chargeLe = 0
    let derniereDirection: CoteDirection | null = null

    /** Vue centrée du modèle (sans accroche) : taille et position d'aperçu. */
    const poserAuCentre = (m: ModeleAnime) => {
      m.racine.position.set(0, -0.15, 0)
      m.racine.quaternion.identity()
      m.racine.scale.setScalar(1.3)
    }

    chargerGlb(animation.modeleUrl, renderer)
      .then((gltf) => {
        if (annule) return
        modele = new ModeleAnime(gltf, animation)
        eclairage.regler(modele.luminosite)
        poserAuCentre(modele)
        scene.add(modele.racine)
        if (centre) {
          const boite = modele.boiteMonde()
          const c = boite.getCenter(new THREE.Vector3())
          modele.racine.position.x -= c.x
          modele.racine.position.y -= c.y
          modele.racine.position.z -= c.z
          camera.position.set(0, 0.25, 3)
          camera.lookAt(0, 0, 0)
        }
        chargeLe = performance.now()
        modele.lancer()
      })
      .catch(() => !annule && setErreur(true))

    /** Champ de la vue 3D calé sur l'image de la caméra (affichée en entier), et part visible à l'écran. */
    const champCamera = (a: AncrageSimule): { fov: number; visible: ChampVue } => {
      const rad = Math.PI / 180
      const v = a.video
      const [vl, vh] = v?.videoWidth ? [v.videoWidth, v.videoHeight] : [3, 4]
      const echelle = Math.min(el.clientWidth / vl, el.clientHeight / vh) * Math.max(1, a.zoom)
      const focale = (Math.max(vl, vh) * echelle) / 2 / Math.tan((CHAMP_GRAND_COTE_DEG / 2) * rad)
      return {
        fov: (2 * Math.atan(el.clientHeight / 2 / focale)) / rad,
        visible: {
          demiV: Math.atan(Math.min(el.clientHeight, vh * echelle) / 2 / focale) / rad,
          demiH: Math.atan(Math.min(el.clientWidth, vl * echelle) / 2 / focale) / rad,
        },
      }
    }

    const signalerDirection = (cote: CoteDirection | null) => {
      if (cote === derniereDirection) return
      derniereDirection = cote
      directionRef.current?.(cote)
    }

    /**
     * Mode accroché : la caméra Three.js est au visiteur (1,6 m du sol), tournée comme le téléphone. À la
     * première mesure de la boussole, le spectacle est posé droit devant, cadré en entier ; il reste ensuite
     * dans cette direction. Sans boussole, il est affiché au centre de l'image.
     */
    const placerAccroche = (m: ModeleAnime, dt: number, maintenant: number) => {
      const a = ancrageRef.current
      if (!a) return
      const rad = Math.PI / 180
      if (orientation) {
        const k = vue.pret ? 1 - Math.exp(-dt * 12) : 1
        vue.cap += ((((orientation.cap - vue.cap) % 360) + 540) % 360 - 180) * k
        vue.inclinaison += (orientation.inclinaison - vue.inclinaison) * k
        vue.pret = true
      }
      if (!vue.pret) {
        // Boussole muette : le modèle reste visible, au centre de l'image (il n'est jamais masqué).
        if (maintenant - chargeLe > DELAI_BOUSSOLE_MS && capPose === null) m.racine.rotation.y += dt * 0.25
        signalerDirection(null)
        return
      }
      const champ = champCamera(a)
      if (Math.abs(champ.fov - camera.fov) > 0.01) {
        camera.fov = champ.fov
        camera.updateProjectionMatrix()
      }
      camera.position.set(0, 0, 0)
      camera.rotation.set(vue.inclinaison * rad, -vue.cap * rad, 0)
      camera.updateMatrixWorld()
      if (capPose === null) {
        // Posé droit devant le visiteur, là où il regarde, à la distance où il tient entier à l'image.
        capPose = vue.cap
        const regard = new THREE.Vector3(Math.sin(capPose * rad), 0, -Math.cos(capPose * rad))
        const pose = poseCadree({ position: new THREE.Vector3(), regard }, champ.visible, m.boiteUnite(), { tailleM: a.tailleM, hauteurM: a.hauteurM, solY: -HAUTEUR_CAMERA_M })
        m.racine.position.copy(pose.position)
        m.racine.quaternion.copy(pose.rotation)
        m.racine.scale.setScalar(pose.taille)
      }
      // Spectacle hors du champ : flèche du côté où tourner le téléphone.
      const centreModele = m.racine.position.clone()
      centreModele.y += m.racine.scale.y * 0.5
      const local = centreModele.applyMatrix4(camera.matrixWorldInverse)
      const angle = Math.atan2(local.x, -local.z) / rad
      const elevation = Math.atan2(local.y, Math.hypot(local.x, local.z)) / rad
      signalerDirection(
        Math.abs(angle) > champ.visible.demiH ? (angle > 0 ? 'droite' : 'gauche') : Math.abs(elevation) > champ.visible.demiV ? (elevation > 0 ? 'haut' : 'bas') : null,
      )
    }

    let precedent = performance.now()
    renderer.setAnimationLoop((maintenant) => {
      const dt = Math.min(0.1, (maintenant - precedent) / 1000)
      precedent = maintenant
      if (modele) {
        if (accroche) placerAccroche(modele, dt, maintenant)
        else modele.racine.rotation.y += dt * 0.25
        modele.mettreAJour(dt)
      }
      renderer.render(scene, camera)
    })
    const observateur = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight)
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight)
      camera.updateProjectionMatrix()
    })
    observateur.observe(el)

    return () => {
      annule = true
      arreterOrientation()
      renderer.setAnimationLoop(null)
      observateur.disconnect()
      directionRef.current?.(null)
      modele?.liberer()
      eclairage.liberer()
      renderer.dispose()
      renderer.domElement.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animation.modeleUrl, animation.clipIndice, animation.lecture, animation.reglages3d, cycle, centre, accroche])

  return (
    <div className="modele-ra" ref={conteneur} aria-hidden="true">
      {erreur && <span className="erreur-modele-ra">{t('ra.modeleIndisponible')}</span>}
    </div>
  )
}
