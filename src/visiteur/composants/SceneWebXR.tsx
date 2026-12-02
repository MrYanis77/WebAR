// Scène de réalité augmentée WebXR (ARCore, Android) pour un spectacle déclenché dans la zone du lieu.
// Le système affiche l'image de la caméra en plein écran et fournit, à chaque image, la pose du téléphone
// et la projection exacte de son objectif (calibrage ARCore) : le modèle est dessiné à sa vraie taille et
// reste accroché au décor, quel que soit le téléphone. L'interface de l'application est superposée
// (dom-overlay). Même interface que SceneRA (moteur 8th Wall), utilisé en repli (iPhone, sans ARCore).
// Le spectacle est posé à ses coordonnées géographiques (GPS et boussole convertis dans le repère de la
// session, en mètres réels, par ra/ancrageGps.ts) ; ou droit devant le visiteur, cadré en entier, si le
// GPS est jugé faux ou la boussole absente. Le suivi d'ARCore le garde ensuite à sa place.
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import * as THREE from 'three'
import type { Animation, PlacementGps } from '../../commun/types'
import { SuiviGps, type MesureGpsRA, type PoseAncree } from '../ra/ancrageGps'
import { suivreCap } from '../ra/boussole'
import { appliquerPose, CHAMP_PAR_DEFAUT, chargerGlb, eclairer, ModeleAnime, poseCadree, type ChampVue, type Eclairage, type Pose } from '../ra/contenu3d'
import type { CommandesScene, CoteDirection, EvenementScene, SpectacleZone } from './SceneRA'

interface Props {
  /** Session ouverte pendant le geste du visiteur (ra/sessionXr.ts). */
  session: XRSession
  animation: Animation
  /** Recherche (re)lancée : l'animation est retirée jusqu'au prochain placement. */
  recherche: boolean
  /** Relance : l'animation repart du début, à la même place. */
  cycle: number
  /** Dernière mesure brute du GPS (contexte/position.tsx), pour l'ancrage géographique du spectacle. */
  gps?: MesureGpsRA | null
  commandes: Ref<CommandesScene>
  onEvenement: (e: EvenementScene) => void
}

/** Intervalle entre deux vérifications de la direction de l'animation et deux mesures de diagnostic. */
const INTERVALLE_VERIFICATION_MS = 500
/**
 * Hauteur du sol dans le repère « local » de la session : son origine est la position du téléphone à
 * l'ouverture, tenu à environ 1,6 m du sol (axe vertical aligné sur la gravité par ARCore).
 */
const SOL_XR_Y = -1.6
/** Adresse avec « ?diag » : mesures détaillées et repère lumineux à l'emplacement du modèle. */
const DIAGNOSTIC = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag')
/** Plus grand côté de la photo (pixels). */
const PHOTO_MAX = 1620

/**
 * Sessions dont la fin est programmée : en développement, React monte deux fois les composants ; la
 * session (qui ne peut pas être rouverte sans un nouveau geste du visiteur) n'est fermée que si la scène
 * n'est pas aussitôt remontée.
 */
const finsProgrammees = new WeakMap<XRSession, number>()

/** Image de la caméra d'une vue (WebXR « camera-access ») : absente des types WebXR installés. */
interface ImageCameraXr {
  readonly width: number
  readonly height: number
}
const imageCamera = (vue: XRView | undefined) => (vue as (XRView & { camera?: ImageCameraXr }) | undefined)?.camera

/**
 * Force la couche WebXR classique (XRWebGLLayer) pendant l'ouverture de la session par three.js. Three.js
 * (r183) choisit une couche de projection (API WebXR Layers) dès que le navigateur expose
 * `XRWebGLBinding.createProjectionLayer`, ce que fait Chrome 156 sur Android, même sans la fonction
 * « layers » dans la session. Constaté sur téléphone (OPPO CPH2797, ARCore) : la scène était dessinée
 * (appels de rendu, aucune erreur WebGL) mais rien ne s'affichait sur l'image de la caméra, ni le modèle
 * ni le repère de diagnostic ; avec XRWebGLLayer, tout s'affiche. Renvoie la fonction qui rétablit l'API.
 */
function sansCouchesDeProjection(): () => void {
  const proto = typeof XRWebGLBinding !== 'undefined' ? (XRWebGLBinding.prototype as unknown as Record<string, unknown>) : null
  const descripteur = proto ? Object.getOwnPropertyDescriptor(proto, 'createProjectionLayer') : undefined
  if (!proto || !descripteur?.configurable) return () => {}
  delete proto.createProjectionLayer
  return () => Object.defineProperty(proto, 'createProjectionLayer', descripteur)
}

/** Champ de vue d'une projection WebXR (demi-angles en degrés). */
function champProjection(p: THREE.Matrix4): ChampVue {
  const m = p.elements
  const deg = 180 / Math.PI
  return { demiV: Math.atan(1 / m[5]) * deg, demiH: Math.atan(1 / m[0]) * deg }
}

export default function SceneWebXR({ session, animation, recherche, cycle, gps = null, commandes, onEvenement }: Props) {
  const signaler = useRef(onEvenement)
  signaler.current = onEvenement
  const gpsRef = useRef(gps)
  gpsRef.current = gps

  const etat = useRef<{
    prete: boolean
    /** Pose du téléphone dans le repère de la session (mise à jour à chaque image). */
    position: THREE.Vector3
    direction: THREE.Vector3
    /** Champ de vue de l'objectif (calibrage ARCore), mis à jour à chaque image. */
    champ: ChampVue
    modele: ModeleAnime | null
    pose: Pose | null
    attente: Pose | null
    /** Spectacle demandé pendant le chargement du modèle : cadré devant le visiteur dès qu'il est prêt. */
    spectacleEnAttente: SpectacleZone | null
    recherche: boolean
    solY: number | null
    eclairage: Eclairage | null
    /** Photo demandée : faite à la prochaine image (l'image de la caméra n'existe que pendant l'image). */
    photo: ((url: string | null) => void) | null
    /** Ancrage géographique (GPS + boussole → repère de la session), alimenté pendant toute la séance. */
    suivi: SuiviGps
  }>({
    prete: false,
    position: new THREE.Vector3(),
    direction: new THREE.Vector3(0, 0, -1),
    champ: CHAMP_PAR_DEFAUT,
    modele: null,
    pose: null,
    attente: null,
    spectacleEnAttente: null,
    recherche,
    solY: null,
    eclairage: null,
    photo: null,
    suivi: new SuiviGps(),
  })

  function poser(pose: Pose, solY = pose.position.y) {
    const e = etat.current
    e.solY = solY
    if (!e.modele) {
      e.attente = pose
      e.spectacleEnAttente = null // une pose précise remplace la pose provisoire en attente
      return
    }
    const deja = e.modele.visible
    e.pose = pose
    appliquerPose(e.modele.racine, pose)
    if (!deja) e.modele.lancer()
  }

  /** Spectacle cadré devant le visiteur (voir CommandesScene.poserDansZone). */
  function poserDansZone(spectacle: SpectacleZone, garderGps = false): boolean {
    const e = etat.current
    if (!e.prete) return false
    e.recherche = false
    // garderGps : pose provisoire, le placement GPS reste demandé (voir SuiviGps.repli).
    if (!garderGps) e.suivi.abandonner()
    if (!e.modele) {
      e.spectacleEnAttente = spectacle
      e.attente = null
      return true
    }
    e.spectacleEnAttente = null
    const pose = poseCadree({ position: e.position, regard: e.direction }, e.champ, e.modele.boiteUnite(), { ...spectacle, solY: SOL_XR_Y })
    poser(pose, pose.solY)
    return true
  }

  /** Spectacle posé à ses coordonnées géographiques (voir CommandesScene.poserGps). */
  function poserGps(placement: PlacementGps): boolean {
    const e = etat.current
    if (!e.prete) return false
    e.recherche = false
    e.spectacleEnAttente = null
    e.attente = null
    // Le modèle apparaît à la première estimation (GPS + nord), calculée à l'image suivante.
    e.suivi.placer(placement, performance.now(), e.direction, !!e.modele?.visible)
    return true
  }

  /** Pose donnée par l'ancrage GPS : la première est appliquée d'un coup, les recalages en douceur. */
  function poserAncre(pose: PoseAncree) {
    const e = etat.current
    e.solY = pose.solY
    if (!e.modele) {
      e.attente = pose
      e.spectacleEnAttente = null // une pose précise remplace la pose provisoire en attente
      return
    }
    if (!e.modele.visible) return poser(pose, pose.solY)
    e.pose = pose // la boucle d'affichage rejoint la nouvelle pose en douceur
  }

  useImperativeHandle(commandes, () => ({
    poserDevant() {
      const e = etat.current
      if (!e.prete) return false
      e.recherche = false
      e.spectacleEnAttente = null
      e.suivi.abandonner()
      const avant = e.direction.clone().setY(0)
      if (avant.lengthSq() < 1e-6) avant.set(0, 0, -1)
      avant.normalize()
      const position = e.position.clone().addScaledVector(avant, 3)
      position.y = SOL_XR_Y
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-avant.x, -avant.z))
      poser({ position, rotation, taille: 2 })
      return true
    },
    poserDansZone: (spectacle: SpectacleZone) => poserDansZone(spectacle),
    poserGps,
    photo() {
      return new Promise<string | null>((resoudre) => {
        etat.current.photo?.(null)
        etat.current.photo = resoudre
      })
    },
  }))

  // Nouvelle recherche : l'animation disparaît jusqu'au prochain placement.
  useEffect(() => {
    const e = etat.current
    e.recherche = recherche
    if (recherche) {
      e.modele?.masquer()
      e.pose = null
      e.attente = null
      e.spectacleEnAttente = null
      e.suivi.abandonner()
    }
  }, [recherche, cycle])

  // Relance : l'animation repart du début, à la même place.
  useEffect(() => {
    const e = etat.current
    if (cycle > 0 && !e.recherche && e.pose) e.modele?.lancer()
  }, [cycle])

  useEffect(() => {
    window.clearTimeout(finsProgrammees.get(session))
    // Démarrage différé d'un tick : en développement, React monte la scène deux fois de suite ; un seul
    // moteur de rendu doit s'attacher à la session.
    let arreter: (() => void) | null = null
    const id = window.setTimeout(() => (arreter = demarrer()), 0)
    return () => {
      window.clearTimeout(id)
      arreter?.()
      // Session fermée seulement si la scène n'est pas aussitôt remontée.
      finsProgrammees.set(
        session,
        window.setTimeout(() => void session.end().catch(() => {}), 300),
      )
    }
    // La session ne change pas pendant la séance ; le modèle seulement si l'animation change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, animation.modeleUrl, animation.clipIndice, animation.lecture])

  /** Moteur de rendu attaché à la session ; renvoie la fonction qui l'arrête. */
  function demarrer(): () => void {
    const e = etat.current
    let annule = false
    if (!animation.modeleUrl) signaler.current({ type: 'modele-indisponible' })
    // Nouveau repère de session : l'ancrage géographique repart de zéro. La boussole est suivie dès
    // l'ouverture : le nord est connu avant même que le visiteur entre dans la zone.
    e.suivi = new SuiviGps()
    const arreterBoussole = suivreCap((valeur, d) => e.suivi.cap(valeur, d.precisionDeg, d.instant))

    // Contexte WebGL compatible WebXR ; le système affiche la caméra derrière (fond transparent).
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2', { xrCompatible: true, alpha: true, antialias: true }) ?? undefined
    const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.xr.enabled = true
    renderer.xr.setReferenceSpaceType('local')
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 5000)
    // Pas d'ombre portée sous les modèles (demande du 02/12).
    const eclairage = eclairer(scene, renderer)
    e.eclairage = eclairage
    document.documentElement.classList.add('ra-webxr')
    // Diagnostic : colonne lumineuse à l'emplacement du modèle, dessinée par-dessus tout (sans texture ni
    // lumière) ; visible même si le modèle ne l'est pas, elle distingue « mal placé » de « non dessiné ».
    const repere = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 40, 0.4).translate(0, 20, 0),
      new THREE.MeshBasicMaterial({ color: 0xff2bd6, depthTest: false, depthWrite: false, transparent: true, opacity: 0.85 }),
    )
    repere.renderOrder = 999
    repere.visible = false
    if (DIAGNOSTIC) scene.add(repere)
    // Diagnostic à distance (outils de développement de Chrome, adresse avec ?diag) : moteur de rendu et session.
    if (DIAGNOSTIC) (window as unknown as { __raXr?: unknown }).__raXr = { renderer, scene, session, gl, etat: e, repere }

    if (animation.modeleUrl)
      chargerGlb(animation.modeleUrl, renderer)
        .then((gltf) => {
          if (annule) return
          const modele = new ModeleAnime(gltf, animation)
          eclairage.regler(modele.luminosite)
          scene.add(modele.racine)
          e.modele = modele
          if (e.spectacleEnAttente) poserDansZone(e.spectacleEnAttente, e.suivi.enRepli) // pose provisoire : le GPS reste demandé
          else if (e.attente) {
            const pose = e.attente
            e.attente = null
            poser(pose, e.solY ?? pose.position.y)
          }
        })
        .catch(() => !annule && signaler.current({ type: 'modele-indisponible' }))

    let horloge = performance.now()
    let derniereVerification = 0
    let dernierSuivi: boolean | null = null
    let derniereDirection: CoteDirection | null = null
    let cameraSignalee = false
    const matriceProjection = new THREE.Matrix4()

    /** Animation hors du champ : de quel côté tourner (ou lever) le téléphone. */
    const signalerDirection = (vue: THREE.Camera | undefined) => {
      let cote: CoteDirection | null = null
      if (vue && e.modele?.visible) {
        const centre = e.modele.racine.getWorldPosition(new THREE.Vector3())
        centre.y += e.modele.racine.scale.y * 0.5
        const local = centre.applyMatrix4(vue.matrixWorldInverse)
        if (local.z > 0) cote = local.x >= 0 ? 'droite' : 'gauche'
        else {
          const ecran = local.applyMatrix4(vue.projectionMatrix)
          if (Math.abs(ecran.x) > 1) cote = ecran.x > 0 ? 'droite' : 'gauche'
          else if (Math.abs(ecran.y) > 1) cote = ecran.y > 0 ? 'haut' : 'bas'
        }
      }
      if (cote !== derniereDirection) {
        derniereDirection = cote
        signaler.current({ type: 'direction', cote })
      }
    }

    const diagnostiquer = (vue: THREE.Camera | undefined, suiviNormal: boolean, image: ImageCameraXr | undefined) => {
      const deg = 180 / Math.PI
      // Où est le modèle par rapport au centre de l'écran (degrés), et jusqu'où l'écran voit.
      let ecart = '—'
      if (vue && e.modele?.visible) {
        const centre = e.modele.racine.getWorldPosition(new THREE.Vector3())
        centre.y += e.modele.racine.scale.y * 0.5
        const l = centre.applyMatrix4(vue.matrixWorldInverse)
        const h = Math.atan2(l.x, -l.z) * deg
        const v = Math.atan2(l.y, Math.hypot(l.x, l.z)) * deg
        const { demiH, demiV } = e.champ
        const dedans = Math.abs(h) <= demiH && Math.abs(v) <= demiV
        ecart = `${h >= 0 ? '+' : ''}${h.toFixed(0)}° / ${v >= 0 ? '+' : ''}${v.toFixed(0)}° (écran ±${demiH.toFixed(0)}° / ±${demiV.toFixed(0)}°) ${dedans ? 'À L’ÉCRAN' : 'hors champ'}`
      }
      signaler.current({
        type: 'diagnostic',
        infos: {
          flux: image ? `${image.width}×${image.height} (ARCore)` : 'ARCore',
          objectif: 'calibrage ARCore',
          champ: `${(e.champ.demiV * 2).toFixed(0)}° × ${(e.champ.demiH * 2).toFixed(0)}° (vertical × horizontal)`,
          suivi: suiviNormal ? 'normal' : 'limité',
          camera: `${e.position.x.toFixed(1)}, ${e.position.y.toFixed(1)}, ${e.position.z.toFixed(1)}`,
          modele: e.modele?.visible ? `à ${e.modele.racine.position.distanceTo(e.position).toFixed(1)} m, taille ${e.modele.racine.scale.x.toFixed(1)} m` : e.modele ? 'masqué' : 'en chargement',
          // Coordonnées locales Three.js du modèle (repère « local » de la session, en mètres).
          'modèle (x, y, z)': e.modele?.visible ? `${e.modele.racine.position.x.toFixed(2)}, ${e.modele.racine.position.y.toFixed(2)}, ${e.modele.racine.position.z.toFixed(2)}` : '—',
          ecart,
          ...e.suivi.diagnostic(),
        },
      })
    }

    /** Photo : image de la caméra (camera-access) et scène 3D, assemblées dans le téléphone. */
    const photographier = (vue: XRView | undefined, cam: THREE.PerspectiveCamera | undefined) => {
      const resoudre = e.photo
      e.photo = null
      if (!resoudre) return
      const image = imageCamera(vue)
      const texture = image ? (renderer.xr.getCameraTexture as unknown as (c: ImageCameraXr) => THREE.Texture | undefined)(image) : undefined
      if (!image || !texture || !cam) return resoudre(null)
      const k = Math.min(1, PHOTO_MAX / Math.max(image.width, image.height))
      const [l, h] = [Math.round(image.width * k), Math.round(image.height * k)]
      const cible = new THREE.WebGLRenderTarget(l, h, { colorSpace: THREE.SRGBColorSpace })
      const fond = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: { image: { value: texture } },
          vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'uniform sampler2D image; varying vec2 vUv; void main() { gl_FragColor = texture2D(image, vUv); }',
          depthTest: false,
          depthWrite: false,
        }),
      )
      const sceneFond = new THREE.Scene().add(fond)
      const camPhoto = new THREE.PerspectiveCamera()
      camPhoto.matrixAutoUpdate = false
      camPhoto.matrixWorldAutoUpdate = false
      camPhoto.matrixWorld.copy(cam.matrixWorld)
      camPhoto.matrixWorldInverse.copy(cam.matrixWorldInverse)
      camPhoto.projectionMatrix.copy(cam.projectionMatrix)
      camPhoto.projectionMatrixInverse.copy(cam.projectionMatrixInverse)
      const avant = renderer.getRenderTarget()
      const autoClear = renderer.autoClear
      try {
        renderer.xr.enabled = false
        renderer.setRenderTarget(cible)
        renderer.setClearColor(0x000000, 1)
        renderer.clear()
        renderer.autoClear = false
        renderer.render(sceneFond, camPhoto)
        renderer.clearDepth()
        renderer.render(scene, camPhoto)
        const pixels = new Uint8Array(l * h * 4)
        renderer.readRenderTargetPixels(cible, 0, 0, l, h, pixels)
        // Lignes lues de bas en haut : retournées dans l'image.
        const sortie = document.createElement('canvas')
        sortie.width = l
        sortie.height = h
        const ctx = sortie.getContext('2d')
        if (!ctx) return resoudre(null)
        const donnees = ctx.createImageData(l, h)
        for (let y = 0; y < h; y++) donnees.data.set(pixels.subarray((h - 1 - y) * l * 4, (h - y) * l * 4), y * l * 4)
        ctx.putImageData(donnees, 0, 0)
        resoudre(sortie.toDataURL('image/jpeg', 0.9))
      } catch {
        resoudre(null)
      } finally {
        renderer.autoClear = autoClear
        renderer.setClearColor(0x000000, 0)
        renderer.xr.enabled = true
        renderer.setRenderTarget(avant)
        cible.dispose()
        fond.geometry.dispose()
        fond.material.dispose()
      }
    }

    const boucle = (_temps: number, frame?: XRFrame) => {
      // Boucle posée après l'ouverture de la session : three.js relance aussi sa boucle de la fenêtre, qui
      // appelait ce rendu une seconde fois par image, hors de l'image XR (rendu inutile et erreur WebGL
      // « INVALID_FRAMEBUFFER_OPERATION » à chaque image, constatée sur téléphone). Seules les images XR comptent.
      if (!frame) return
      const maintenant = performance.now()
      const dt = Math.min(0.1, (maintenant - horloge) / 1000)
      horloge = maintenant
      const reference = renderer.xr.getReferenceSpace()
      const vue = frame && reference ? frame.getViewerPose(reference) : undefined
      const camVue = renderer.xr.getCamera().cameras[0] as THREE.PerspectiveCamera | undefined
      // three.js vient de lire l'image de la caméra (camera-access) avec ses propres appels WebGL : son suivi
      // de l'état WebGL (textures liées…) est remis à zéro, sinon le modèle peut être dessiné avec la mauvaise
      // texture (l'image de la caméra) et se confondre avec le décor. La cible de rendu WebXR est rétablie.
      const cibleXr = renderer.getRenderTarget()
      renderer.resetState()
      renderer.setRenderTarget(cibleXr)
      if (vue) {
        const { position: p, orientation: o } = vue.transform
        e.position.set(p.x, p.y, p.z)
        e.direction.set(0, 0, -1).applyQuaternion(new THREE.Quaternion(o.x, o.y, o.z, o.w))
        // Champ de l'objectif d'après la projection fournie par ARCore (exacte pour chaque téléphone).
        const projection = vue.views[0]?.projectionMatrix
        if (projection) e.champ = champProjection(matriceProjection.fromArray(projection))
        e.prete = true
        if (!cameraSignalee) {
          cameraSignalee = true
          signaler.current({ type: 'camera' })
        }
        const normal = !vue.emulatedPosition
        if (normal !== dernierSuivi) {
          dernierSuivi = normal
          signaler.current({ type: 'suivi', normal })
        }
        if (maintenant - derniereVerification > INTERVALLE_VERIFICATION_MS) {
          derniereVerification = maintenant
          signalerDirection(camVue)
          diagnostiquer(camVue, normal, imageCamera(vue.views[0]))
        }
        // Ancrage géographique : mesures du GPS et de la boussole associées à la pose du téléphone, puis
        // pose du spectacle à ses coordonnées (première pose, recalage net seulement).
        const provisoire = e.suivi.enRepli
        const ancree = e.suivi.image(maintenant, e.position, e.direction, gpsRef.current)
        const enAttente = e.suivi.placementCourant
        if (ancree && provisoire) {
          // Posé devant le visiteur en attendant : il rejoint d'un coup sa place de l'atelier.
          poser(ancree, ancree.solY)
          signaler.current({ type: 'pose-gps' })
        } else if (ancree) poserAncre(ancree)
        else if (enAttente && e.suivi.repli(maintenant)) {
          // Boussole absente, ou GPS encore trop imprécis : le spectacle est posé devant le visiteur en
          // attendant ; le suivi continue et l'enverra à ses coordonnées dès qu'il le pourra.
          poserDansZone({ tailleM: enAttente.tailleM, hauteurM: enAttente.hauteurM }, true)
          signaler.current({ type: 'pose-devant' })
        }
      }
      if (e.modele && e.pose) appliquerPose(e.modele.racine, e.pose, 1 - Math.exp(-dt * 8))
      e.modele?.mettreAJour(dt)
      repere.visible = !!e.modele?.visible
      if (e.modele?.visible) repere.position.set(e.modele.racine.position.x, e.solY ?? e.modele.racine.position.y, e.modele.racine.position.z)
      if (e.modele?.visible) eclairage.suivre(e.modele.racine.position, e.modele.racine.scale.x, e.solY ?? e.modele.racine.position.y)
      else eclairage.masquerOmbre()
      renderer.render(scene, camera)
      if (e.photo) photographier(vue?.views[0], renderer.xr.getCamera().cameras[0] as THREE.PerspectiveCamera | undefined)
    }

    const finSession = () => {
      if (!annule) signaler.current({ type: 'session-terminee' })
    }
    session.addEventListener('end', finSession)
    renderer.setClearColor(0x000000, 0)
    const retablirCouches = sansCouchesDeProjection()
    renderer.xr
      .setSession(session)
      .then(() => {
        if (!annule) renderer.setAnimationLoop(boucle)
      })
      .catch((err: unknown) => !annule && signaler.current({ type: 'erreur', message: err instanceof Error ? err.message : 'WebXR' }))
      .finally(retablirCouches)

    return () => {
      annule = true
      arreterBoussole()
      e.suivi.abandonner()
      session.removeEventListener('end', finSession)
      renderer.setAnimationLoop(null)
      document.documentElement.classList.remove('ra-webxr')
      e.photo?.(null)
      e.photo = null
      eclairage.liberer()
      e.eclairage = null
      e.modele?.liberer()
      e.modele = null
      e.prete = false
      e.pose = null
      e.attente = null
      e.spectacleEnAttente = null
      repere.geometry.dispose()
      repere.material.dispose()
      renderer.dispose()
    }
  }

  return null
}
