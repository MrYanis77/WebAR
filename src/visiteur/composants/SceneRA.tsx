// Scène de réalité augmentée : moteur 8th Wall (caméra, reconnaissance d'image, SLAM) + Three.js.
// Le moteur affiche la caméra dans le canevas et pilote la caméra Three.js ; ce composant y ajoute le
// modèle de l'animation et le pose dans l'environnement du visiteur :
//  - sur l'affiche dès qu'elle est reconnue, puis le SLAM le garde en place
//    quand le visiteur détourne le téléphone ; viser de nouveau la cible recale l'animation ;
//  - spectacle (visiteur dans la zone du lieu) : à ses coordonnées géographiques (poserGps : GPS et
//    boussole convertis dans le repère SLAM par ra/ancrageGps.ts), puis le SLAM le garde à sa place ;
//    ou droit devant le visiteur, cadré en entier (poserDansZone : GPS jugé faux, boussole absente) ;
//  - devant le visiteur, à la demande (affiche non reconnue).
// Chargé seulement à l'ouverture de la caméra (import dynamique depuis VueRA).
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import * as THREE from 'three'
import type { GeometrieAffiche } from '../../commun/impression'
import type { Animation, CibleImage, PlacementGps, PlacementQr } from '../../commun/types'
import {
  creerDetecteurCoins,
  instantaneCamera,
  mesurerQr,
  modulesQrAffiche,
  pointMedian,
  poseAfficheQr,
  triangulerQr,
  type DetecteurCoins,
  type MesureQr,
} from '../ra/ancrageQr'
import { SuiviGps, type MesureGpsRA, type PoseAncree } from '../ra/ancrageGps'
import { suivreCap } from '../ra/boussole'
import {
  appliquerPose,
  chargerGlb,
  eclairer,
  ModeleAnime,
  poseCadree,
  poseDevant,
  poseSurCible,
  REGLAGE_AFFICHE_DEFAUT,
  type ChampVue,
  type Eclairage,
  type Pose,
  type ReglageAffiche,
} from '../ra/contenu3d'
import { chargerMoteur, type DetailCible, type ModulePipeline, type Xr8 } from '../ra/moteur'
import { imposerObjectif, objectifPrincipal } from '../ra/objectif'

export type EvenementScene =
  | { type: 'camera' } // image de la caméra reçue : la recherche commence
  | { type: 'camera-refusee' }
  | { type: 'incompatible' }
  | { type: 'erreur'; message: string }
  | { type: 'modele-indisponible' }
  | { type: 'cible-trouvee'; nom: string }
  | { type: 'cible-perdue' }
  | { type: 'suivi'; normal: boolean }
  | { type: 'lumiere'; sombre: boolean }
  /** Zoom nécessaire pour que l'image de la caméra remplisse tout l'écran (bouton « Plein écran »). */
  | { type: 'cadrage'; couverture: number }
  /** Animation posée mais hors du champ de la caméra : de quel côté tourner (ou lever) le téléphone. */
  | { type: 'direction'; cote: CoteDirection | null }
  /** Session WebXR fermée par le système (bouton retour d'Android) : la vue RA se ferme. */
  | { type: 'session-terminee' }
  /** Mesures techniques (panneau de diagnostic, adresse avec ?diag). */
  | { type: 'diagnostic'; infos: Record<string, string> }
  /** Placement GPS pas encore possible (boussole absente, GPS imprécis) : spectacle posé devant le visiteur en attendant. */
  | { type: 'pose-devant' }
  /** Spectacle (posé devant le visiteur en attendant) arrivé à ses coordonnées de l'atelier. */
  | { type: 'pose-gps' }

export type CoteDirection = 'gauche' | 'droite' | 'haut' | 'bas'

/** Spectacle à faire apparaître devant le visiteur : taille et hauteur du socle réglées dans l'atelier (m). */
export interface SpectacleZone {
  tailleM: number
  hauteurM: number
}

export interface CommandesScene {
  /** Pose l'animation devant le visiteur (affiche non reconnue). Renvoie false si la scène n'est pas prête. */
  poserDevant(): boolean
  /**
   * Spectacle, visiteur dans la zone du lieu : l'animation apparaît droit devant lui, au sol, cadrée en
   * entier dans le champ de la caméra (sans GPS ni boussole), puis reste à sa place dans le décor. Appelé
   * de nouveau, elle est replacée devant lui. Modèle encore en chargement : posé dès qu'il est prêt.
   * Renvoie false si la caméra n'est pas encore prête.
   */
  poserDansZone(spectacle: SpectacleZone): boolean
  /**
   * Spectacle posé à ses coordonnées géographiques (atelier spectacle) : la position GPS et le nord de la
   * boussole sont convertis dans le repère du suivi, le modèle y reste ensuite fixe (il ne suit pas la
   * caméra ; on peut tourner autour). Sans boussole après quelques secondes : posé devant le visiteur.
   * Renvoie false si la caméra n'est pas encore prête.
   */
  poserGps(placement: PlacementGps): boolean
  /** Photo de la caméra et de la scène 3D (data URL JPEG), assemblée dans le téléphone. */
  photo(): Promise<string | null>
}

interface Props {
  animation: Animation
  /** Cible d'image de l'affiche à reconnaître (aucune pour un spectacle : il apparaît dans la zone du lieu). */
  cibles: CibleImage[]
  /** Façade : l'animation est posée au-dessus du détail reconnu, en plus grand. */
  mode: 'affiche' | 'monument'
  reglage?: ReglageAffiche
  /** Hauteur réelle (m) de la cible imprimée : échelle du déplacement de l'animation autour de l'affiche. */
  hauteurCibleM?: number
  /**
   * Affiche : son QR code (code, placement sur l'affiche, géométrie imprimée). Lu dans l'image de la
   * caméra, il pose l'animation sur l'affiche même quand l'image entière n'est pas reconnue (ra/ancrageQr.ts).
   */
  qr?: { code: string; placement: PlacementQr; geometrie: GeometrieAffiche }
  /** Recherche (re)lancée : l'animation est retirée jusqu'à la prochaine reconnaissance. */
  recherche: boolean
  /** Relance : l'animation repart du début, à la même place. */
  cycle: number
  /**
   * Zoom de l'affichage : 1 = tout le champ de la caméra, sans recadrage (bandes noires si l'écran n'a
   * pas les proportions de la caméra). Agrandit ensemble l'image de la caméra et la scène 3D.
   */
  zoom: number
  /** Dernière mesure brute du GPS (contexte/position.tsx), pour l'ancrage géographique du spectacle. */
  gps?: MesureGpsRA | null
  commandes: Ref<CommandesScene>
  onEvenement: (e: EvenementScene) => void
}

/** Informations internes du moteur 8th Wall (modèle de téléphone reconnu, focale supposée) : diagnostic. */
const moteurInterne = () => (window as unknown as { _c8?: { deviceModel?: string; focalLength?: number } })._c8

/** Exposition moyenne de l'image (−1 à 1) en dessous de laquelle l'éclairage est jugé trop faible. */
const SEUIL_SOMBRE = -0.55

/** Intervalle entre deux vérifications de la direction de l'animation et deux mesures de diagnostic. */
const INTERVALLE_VERIFICATION_MS = 500

/** Affiche posée sur son QR code : durée pendant laquelle sa distance est encore affinée. */
const DUREE_AFFINAGE_QR_MS = 20000

/** Deux poses assez proches pour ne pas déplacer le modèle (moins de 10 % de sa taille, moins de 6°). */
function procheDe(a: Pose, b: Pose) {
  return a.position.distanceTo(b.position) < 0.1 * a.taille && Math.abs(a.taille - b.taille) < 0.1 * a.taille && a.rotation.angleTo(b.rotation) < 0.1
}

/** Hauteur du sol dans le repère SLAM : la caméra y démarre à 1,6 m (voir onStart). */
const SOL_SLAM_Y = 0

export default function SceneRA({ animation, cibles, mode, reglage = animation.reglageAffiche ?? REGLAGE_AFFICHE_DEFAUT, hauteurCibleM, qr, recherche, cycle, zoom, gps = null, commandes, onEvenement }: Props) {
  const gpsRef = useRef(gps)
  gpsRef.current = gps
  const hauteurCibleRef = useRef(hauteurCibleM)
  hauteurCibleRef.current = hauteurCibleM
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const cadre = useRef<HTMLDivElement>(null)
  const conteneur = useRef<HTMLDivElement>(null)
  const canevas = useRef<HTMLCanvasElement>(null)
  const signaler = useRef(onEvenement)
  signaler.current = onEvenement
  const reglageRef = useRef(reglage)
  reglageRef.current = reglage
  const qrRef = useRef(qr)
  qrRef.current = qr

  // État partagé entre le pipeline du moteur (hors React) et les commandes.
  const etat = useRef<{
    xr8: Xr8 | null
    camera: THREE.PerspectiveCamera | null
    modele: ModeleAnime | null
    /** Pose visée : la racine du modèle la rejoint en douceur à chaque image. */
    pose: Pose | null
    /** Pose en attente quand le modèle n'est pas encore chargé. */
    attente: Pose | null
    /** Spectacle demandé pendant le chargement du modèle : cadré devant le visiteur dès qu'il est prêt. */
    spectacleEnAttente: SpectacleZone | null
    recherche: boolean
    /** Éclairage (soleil et ombre portée sur le sol). */
    eclairage: Eclairage | null
    /** Hauteur du sol réel sous le modèle (repère SLAM) : son ombre y est dessinée. */
    solY: number | null
    /** Ancrage géographique (GPS + boussole → repère SLAM), alimenté pendant toute la séance. */
    suivi: SuiviGps
  }>({
    xr8: null,
    camera: null,
    modele: null,
    pose: null,
    attente: null,
    spectacleEnAttente: null,
    recherche,
    eclairage: null,
    solY: null,
    suivi: new SuiviGps(),
  })

  /**
   * Pose (ou recale) le modèle ; `suivre` = recalage doux sur une cible déjà posée. `solY` : hauteur du
   * sol réel (modèle posé en hauteur) ; par défaut, le socle du modèle.
   */
  function poser(pose: Pose, suivre = false, solY = pose.position.y) {
    const e = etat.current
    e.solY = solY
    if (!e.modele) {
      e.attente = pose
      e.spectacleEnAttente = null // une pose précise remplace la pose provisoire en attente
      return
    }
    const deja = e.modele.visible
    e.pose = pose
    if (!deja || !suivre) {
      appliquerPose(e.modele.racine, pose)
      if (!deja) e.modele.lancer()
    }
  }

  /**
   * Champ de la caméra réellement visible à l'écran : celui du moteur (focale du téléphone), réduit par le
   * zoom du visiteur, qui recadre l'image.
   */
  function champVisible(camera: THREE.PerspectiveCamera): ChampVue {
    const deg = Math.PI / 180
    const boite = conteneur.current
    const cadreEl = cadre.current
    const z = Math.max(1, zoomRef.current)
    const partL = boite && cadreEl?.offsetWidth ? Math.min(1, boite.clientWidth / (cadreEl.offsetWidth * z)) : 1
    const partH = boite && cadreEl?.offsetHeight ? Math.min(1, boite.clientHeight / (cadreEl.offsetHeight * z)) : 1
    const tanV = Math.tan((camera.fov * deg) / 2)
    return { demiV: Math.atan(tanV * partH) / deg, demiH: Math.atan(tanV * Math.max(camera.aspect, 0.3) * partL) / deg }
  }

  /** Spectacle cadré devant le visiteur (voir CommandesScene.poserDansZone). */
  function poserDansZone(spectacle: SpectacleZone, garderGps = false): boolean {
    const e = etat.current
    const camera = e.camera
    if (!camera) return false
    e.recherche = false
    // garderGps : pose provisoire, le placement GPS reste demandé (voir SuiviGps.repli).
    if (!garderGps) e.suivi.abandonner()
    if (!e.modele) {
      // Modèle en chargement : il sera cadré devant le visiteur, là où il regardera à ce moment-là.
      e.spectacleEnAttente = spectacle
      e.attente = null
      return true
    }
    e.spectacleEnAttente = null
    const pose = poseCadree(
      { position: camera.getWorldPosition(new THREE.Vector3()), regard: camera.getWorldDirection(new THREE.Vector3()) },
      champVisible(camera),
      e.modele.boiteUnite(),
      { ...spectacle, solY: SOL_SLAM_Y },
    )
    poser(pose, false, pose.solY)
    return true
  }

  /** Spectacle posé à ses coordonnées géographiques (voir CommandesScene.poserGps). */
  function poserGps(placement: PlacementGps): boolean {
    const e = etat.current
    const camera = e.camera
    if (!camera) return false
    e.recherche = false
    e.spectacleEnAttente = null
    e.attente = null
    // Le modèle apparaît à la première estimation (GPS + nord), calculée à l'image suivante.
    e.suivi.placer(placement, performance.now(), camera.getWorldDirection(new THREE.Vector3()), !!e.modele?.visible)
    return true
  }

  /** Pose donnée par l'ancrage GPS : la première est appliquée d'un coup, les recalages en douceur. */
  function poserAncre(pose: PoseAncree) {
    poser(pose, true, pose.solY)
  }

  useImperativeHandle(commandes, () => ({
    poserDevant() {
      const { camera } = etat.current
      if (!camera) return false
      etat.current.recherche = false
      etat.current.spectacleEnAttente = null
      etat.current.suivi.abandonner()
      poser(poseDevant(camera, mode === 'monument' ? 2 : 1, etat.current.modele?.boiteUnite()))
      return true
    },
    poserDansZone: (spectacle: SpectacleZone) => poserDansZone(spectacle),
    poserGps,
    async photo() {
      const xr8 = etat.current.xr8
      if (!xr8) return null
      try {
        return `data:image/jpeg;base64,${await xr8.CanvasScreenshot.takeScreenshot()}`
      } catch {
        return null
      }
    },
  }))

  // Nouvelle recherche : l'animation disparaît jusqu'à la prochaine reconnaissance.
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

  // Cycle de vie du moteur : chargé une fois, démarré à l'ouverture de la vue, arrêté en la quittant.
  const cleCibles = cibles.map((c) => c.name).join(',')
  useEffect(() => {
    const canvas = canevas.current
    const boite = conteneur.current
    if (!canvas || !boite) return
    if (!animation.modeleUrl) {
      signaler.current({ type: 'modele-indisponible' })
      return
    }
    let annule = false
    let demarre = false
    let liberer: (() => void) | null = null
    const e = etat.current
    // Nouveau moteur, nouveau repère SLAM : l'ancrage géographique repart de zéro. La boussole est suivie
    // dès l'ouverture (spectacle) : le nord est connu avant même que le visiteur entre dans la zone.
    e.suivi = new SuiviGps()
    const arreterBoussole = mode === 'monument' ? suivreCap((valeur, d) => e.suivi.cap(valeur, d.precisionDeg, d.instant)) : () => {}
    const positionCamera = new THREE.Vector3()
    const regardCamera = new THREE.Vector3()

    // Le moteur remplit le canevas avec l'image de la caméra en la RECADRANT si leurs proportions
    // diffèrent (videoWidth / videoHeight de l'élément vidéo contre largeur / hauteur du canevas) : c'était
    // le « zoom » de la caméra, alors que la photo du moteur, elle, montre tout le flux. Le canevas prend
    // donc exactement les proportions du flux (telles que le moteur les lit, sans les retourner) et tient
    // entièrement dans l'écran : tout le champ est visible. Le zoom du visiteur agrandit ensuite le cadre.
    let proportionCamera = 0 // largeur / hauteur de l'image de la caméra, une fois connue
    let derniereCouverture = 0
    const surTailleVideo = (largeur: number, hauteur: number) => {
      if (!largeur || !hauteur) return
      const p = largeur / hauteur
      if (Math.abs(p - proportionCamera) < 1e-3) return
      proportionCamera = p
      redimensionner()
    }
    const redimensionner = () => {
      const [bl, bh] = [boite.clientWidth, boite.clientHeight]
      const p = proportionCamera || (bh > bl ? 3 / 4 : 4 / 3)
      const [l, h] = bl / bh > p ? [bh * p, bh] : [bl, bl / p]
      const cadreEl = cadre.current
      if (cadreEl) {
        cadreEl.style.width = `${l}px`
        cadreEl.style.height = `${h}px`
      }
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(l * ratio))
      canvas.height = Math.max(1, Math.round(h * ratio))
      const couverture = Math.max(bl / l, bh / h)
      if (Math.abs(couverture - derniereCouverture) > 1e-3) {
        derniereCouverture = couverture
        signaler.current({ type: 'cadrage', couverture })
      }
    }
    redimensionner()
    const observateur = new ResizeObserver(redimensionner)
    observateur.observe(boite)

    /** Affiche reconnue par 8th Wall : plus précise que le QR code, qui cesse alors d'être suivi. */
    let ancreeSurCible = false
    const surCible = (detail: DetailCible, nouvelle: boolean) => {
      if (!cibles.some((c) => c.name === detail.name)) return
      // Pendant une recherche, ou pour recaler l'animation déjà posée sur cette cible.
      if (!e.recherche && !e.modele?.visible && !e.attente) return
      ancreeSurCible = true
      const premiere = e.recherche
      e.recherche = false
      const pose = poseSurCible(detail, reglageRef.current, hauteurCibleRef.current)
      // Recalage continu : les petites variations de la reconnaissance (bruit d'une image à l'autre)
      // sont ignorées, sinon le modèle tremble. Seul un vrai décalage (dérive du SLAM) le recale.
      if (!premiere && e.pose && procheDe(e.pose, pose)) return
      poser(pose, !premiere)
      if (nouvelle || premiere) signaler.current({ type: 'cible-trouvee', nom: detail.name })
    }

    let dernierSuivi: boolean | null = null
    let derniereVerification = 0
    let derniereDirection: CoteDirection | null = null
    let dernierSombre = false
    let horloge = performance.now()
    let videoMoteur: HTMLVideoElement | null = null

    // Affiche : lecture continue de son QR code dans l'image de la caméra (ra/ancrageQr.ts). L'animation
    // est posée sur l'affiche dès que quelques lectures concordent, même si l'affiche entière n'est jamais
    // reconnue (vue en partie, projetée, délavée). La lecture continue ensuite pour mesurer la vraie
    // distance du mur : posée trop près ou trop loin, l'animation glissait sur l'affiche dès que le
    // téléphone bougeait. Une fois la distance confirmée, elle ne bouge plus.
    let detecteurQr: Promise<DetecteurCoins> | null = null
    let minuteurQr = 0
    let lectureQrLancee = false
    const mesuresQr: MesureQr[] = []
    /** Points de l'environnement (SLAM) trouvés sous le centre du QR code. */
    const pointsSlamQr: THREE.Vector3[] = []
    let premierePoseQr = 0
    let qrFige = false
    const lireQr = async () => {
      minuteurQr = 0
      const infos = qrRef.current
      if (annule || !infos || mode !== 'affiche' || ancreeSurCible || qrFige) return
      const camera = e.camera
      const video = videoMoteur
      // Suivi de l'environnement établi : avant, la pose de la caméra n'est pas fiable.
      if (camera && video && video.readyState >= 2 && dernierSuivi && (e.recherche || e.modele?.visible || e.attente)) {
        try {
          detecteurQr ??= creerDetecteurCoins()
          const detecter = await detecteurQr
          const vue = instantaneCamera(camera)
          const lu = await detecter(video)
          const modules = lu && modulesQrAffiche(lu.texte, infos.code)
          if (lu && modules && !annule && !ancreeSurCible) {
            // Distance réelle du QR code mesurée par le SLAM (affiche projetée ou d'un autre format).
            const distanceSlam = ([u, v]: [number, number]) => {
              const points = e.xr8?.XrController.hitTest?.(u, v, ['FEATURE_POINT']) ?? []
              const d = points.map((p) => vue.position.distanceTo(new THREE.Vector3(p.position.x, p.position.y, p.position.z))).sort((a, b) => a - b)
              return d.length ? d[Math.floor(d.length / 2)] : null
            }
            const mesure = mesurerQr(lu.coins, vue, infos.placement, infos.geometrie, modules, distanceSlam)
            if (mesure) {
              mesuresQr.push(mesure)
              if (mesuresQr.length > 60) mesuresQr.shift()
              if (mesure.distanceSlam) pointsSlamQr.push(mesure.origine.clone().addScaledVector(mesure.direction, mesure.distanceSlam))
              if (pointsSlamQr.length > 30) pointsSlamQr.shift()
              // Profondeur : triangulation depuis plusieurs points de vue (la plus sûre), sinon points de
              // l'environnement sous le QR code, sinon taille imprimée de l'affiche.
              const slam = pointsSlamQr.length >= 3 ? pointMedian(pointsSlamQr) : null
              const triangule = triangulerQr(mesuresQr, slam ? slam.distanceTo(mesure.origine) : mesure.distanceImprimee)
              const affiche = poseAfficheQr(mesuresQr, triangule ?? slam, infos.placement, infos.geometrie, modules)
              const stable = affiche && poseSurCible(affiche, reglageRef.current, hauteurCibleRef.current)
              if (stable) {
                if (e.recherche) {
                  e.recherche = false
                  poser(stable)
                  premierePoseQr = performance.now()
                  signaler.current({ type: 'cible-trouvee', nom: 'qr' })
                } else if (!e.pose || !procheDe(e.pose, stable)) {
                  // Recalage en douceur, seulement si la place a vraiment changé (pas de tremblement).
                  poser(stable, true)
                  premierePoseQr ||= performance.now()
                }
                // Distance confirmée par la triangulation : place définitive, le SLAM la garde fixe.
                if (triangule) qrFige = true
              }
            }
          }
        } catch {
          /* image illisible : nouvel essai à la lecture suivante */
        }
      }
      // Visiteur immobile (pas de triangulation possible) : la place est gardée 20 s après la première pose.
      if (premierePoseQr && performance.now() - premierePoseQr > DUREE_AFFINAGE_QR_MS) qrFige = true
      if (!annule && !ancreeSurCible && !qrFige) minuteurQr = window.setTimeout(() => void lireQr(), 150)
    }

    /** Mesures pour le panneau de diagnostic : flux de la caméra, champ de vue, suivi, place du modèle. */
    const diagnostiquer = (camera: THREE.PerspectiveCamera, suiviNormal: boolean, raison?: string) => {
      const piste = videoMoteur?.srcObject instanceof MediaStream ? videoMoteur.srcObject.getVideoTracks()[0] : undefined
      const reglages = (piste?.getSettings?.() ?? {}) as MediaTrackSettings & { zoom?: number }
      const capacites = (piste?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { zoom?: { min: number; max: number } }
      const position = camera.getWorldPosition(new THREE.Vector3())
      const champ = champVisible(camera)
      signaler.current({
        type: 'diagnostic',
        infos: {
          flux: videoMoteur ? `${videoMoteur.videoWidth}×${videoMoteur.videoHeight}` : '?',
          objectif: piste?.label || '?',
          // Téléphone reconnu par le moteur et focale qu'il suppose pour dessiner la 3D sur l'image.
          appareil: `${moteurInterne()?.deviceModel || '?'} · focale ${moteurInterne()?.focalLength?.toFixed(2) ?? '?'}`,
          zoom: reglages.zoom !== undefined ? `${reglages.zoom} (min ${capacites.zoom?.min ?? '?'})` : 'n/a',
          champ: `${(champ.demiV * 2).toFixed(0)}° × ${(champ.demiH * 2).toFixed(0)}° (vertical × horizontal)`,
          cadre: cadre.current ? `${cadre.current.offsetWidth}×${cadre.current.offsetHeight}` : '?',
          suivi: suiviNormal ? 'normal' : `limité (${raison ?? '?'})`,
          camera: `${position.x.toFixed(1)}, ${position.y.toFixed(1)}, ${position.z.toFixed(1)}`,
          modele: e.modele?.visible ? `à ${e.modele.racine.position.distanceTo(position).toFixed(1)} m, taille ${e.modele.racine.scale.x.toFixed(1)} m` : e.modele ? 'masqué' : 'en chargement',
          // Coordonnées locales Three.js du modèle (repère SLAM ; unités « responsive » : ≈ m si le téléphone est à 1,6 m du sol).
          'modèle (x, y, z)': e.modele?.visible ? `${e.modele.racine.position.x.toFixed(2)}, ${e.modele.racine.position.y.toFixed(2)}, ${e.modele.racine.position.z.toFixed(2)}` : '—',
          ...(mode === 'monument' ? e.suivi.diagnostic() : {}),
        },
      })
    }

    /**
     * Animation hors du champ : indique de quel côté tourner le téléphone, ou s'il faut le lever ou le
     * baisser. Le champ visible tient compte du zoom.
     */
    const signalerDirection = (camera: THREE.PerspectiveCamera) => {
      let cote: CoteDirection | null = null
      if (e.modele?.visible) {
        const centre = e.modele.racine.getWorldPosition(new THREE.Vector3())
        centre.y += e.modele.racine.scale.y * 0.5
        const local = centre.applyMatrix4(camera.matrixWorldInverse)
        const deg = Math.PI / 180
        const angle = Math.atan2(local.x, -local.z) / deg
        const elevation = Math.atan2(local.y, Math.hypot(local.x, local.z)) / deg
        const { demiH, demiV } = champVisible(camera)
        if (Math.abs(angle) > demiH) cote = angle > 0 ? 'droite' : 'gauche'
        else if (Math.abs(elevation) > demiV) cote = elevation > 0 ? 'haut' : 'bas'
      }
      if (cote !== derniereDirection) {
        derniereDirection = cote
        signaler.current({ type: 'direction', cote })
      }
    }

    const moduleScene: ModulePipeline = {
      name: 'montbeliard-scene',
      onStart: () => {
        const xr8 = e.xr8!
        const { scene, camera, renderer } = xr8.Threejs.xrScene()
        renderer.outputColorSpace = THREE.SRGBColorSpace
        // Origine du repère SLAM : caméra à 1,6 m du sol (sol à y = 0), unités proches du mètre.
        camera.position.set(0, 1.6, 0)
        xr8.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion })
        e.camera = camera
        // Pas d'ombre portée sous les modèles (demande du 02/12).
        const eclairage = eclairer(scene, renderer)
        e.eclairage = eclairage
        chargerGlb(animation.modeleUrl!, renderer)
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
              poser(pose, false, e.solY ?? pose.position.y)
            }
          })
          .catch(() => !annule && signaler.current({ type: 'modele-indisponible' }))
        liberer = () => {
          eclairage.liberer()
          e.eclairage = null
          e.modele?.liberer()
          e.modele = null
          e.camera = null
        }
      },
      onUpdate: ({ processCpuResult }) => {
        const maintenant = performance.now()
        // Taille réelle du flux, relue à chaque image : le moteur ne signale pas la première taille
        // (seulement ses changements), et le flux n'a souvent pas encore ses dimensions à « hasVideo ».
        if (videoMoteur) surTailleVideo(videoMoteur.videoWidth, videoMoteur.videoHeight)
        const dt = Math.min(0.1, (maintenant - horloge) / 1000)
        horloge = maintenant
        // Ancrage géographique : mesures du GPS et de la boussole associées à la pose de la caméra, puis
        // pose du spectacle à ses coordonnées (première pose, recalage net seulement).
        if (mode === 'monument' && e.camera) {
          const provisoire = e.suivi.enRepli
          const ancree = e.suivi.image(maintenant, e.camera.getWorldPosition(positionCamera), e.camera.getWorldDirection(regardCamera), gpsRef.current)
          const enAttente = e.suivi.placementCourant
          if (ancree && provisoire) {
            // Posé devant le visiteur en attendant : il rejoint d'un coup sa place de l'atelier.
            poser(ancree, false, ancree.solY)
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
        if (e.modele?.visible && e.eclairage) e.eclairage.suivre(e.modele.racine.position, e.modele.racine.scale.x, e.solY ?? e.modele.racine.position.y)
        else e.eclairage?.masquerOmbre()
        const realite = processCpuResult.reality
        if (!realite) return
        const normal = realite.trackingStatus !== 'LIMITED'
        if (e.camera && maintenant - derniereVerification > INTERVALLE_VERIFICATION_MS) {
          derniereVerification = maintenant
          signalerDirection(e.camera)
          diagnostiquer(e.camera, normal, realite.trackingReason)
        }
        if (normal !== dernierSuivi) {
          dernierSuivi = normal
          signaler.current({ type: 'suivi', normal })
        }
        const exposition = realite.lighting?.exposure
        if (typeof exposition === 'number') {
          const sombre = dernierSombre ? exposition < SEUIL_SOMBRE + 0.1 : exposition < SEUIL_SOMBRE
          if (sombre !== dernierSombre) {
            dernierSombre = sombre
            signaler.current({ type: 'lumiere', sombre })
          }
        }
      },
      onVideoSizeChange: ({ videoWidth, videoHeight }) => surTailleVideo(videoWidth, videoHeight),
      onCameraStatusChange: ({ status, reason, video }) => {
        if (status === 'hasVideo') {
          // Le zoom matériel du flux n'est jamais modifié : le moteur calcule la perspective et le suivi SLAM
          // avec l'objectif tel qu'il est ouvert ; un autre zoom décalerait le modèle de sa place réelle.
          if (video) {
            videoMoteur = video
            surTailleVideo(video.videoWidth, video.videoHeight)
          }
          if (!lectureQrLancee) {
            lectureQrLancee = true
            void lireQr()
          }
          signaler.current({ type: 'camera' })
        }
        if (status === 'failed') signaler.current(reason === 'DENY_CAMERA' ? { type: 'camera-refusee' } : { type: 'erreur', message: reason ?? 'camera' })
      },
      onException: (erreur) => {
        // Autorisation refusée : { type: 'permission', permission: 'camera' | 'deviceorientation' | … }.
        const refus = erreur as { type?: string; permission?: string } | null
        if (refus?.type === 'permission' && refus.permission === 'camera') return signaler.current({ type: 'camera-refusee' })
        // Capteurs de mouvement refusés ou absents, navigateur non pris en charge : repli sur l'aperçu simulé.
        signaler.current({ type: 'erreur', message: erreur instanceof Error ? erreur.message : JSON.stringify(erreur) })
      },
      listeners: [
        { event: 'reality.imagefound', process: ({ detail }) => surCible(detail as DetailCible, true) },
        { event: 'reality.imageupdated', process: ({ detail }) => surCible(detail as DetailCible, false) },
        { event: 'reality.imagelost', process: () => signaler.current({ type: 'cible-perdue' }) },
      ],
    }

    // Objectif principal (« 1× ») choisi avant le démarrage : le moteur ouvre lui-même la caméra.
    let retablirObjectif: (() => void) | null = null
    Promise.all([chargerMoteur(), objectifPrincipal()])
      .then(([xr8, objectif]) => {
        if (annule) return
        if (!xr8.XrDevice.isDeviceBrowserCompatible({ allowedDevices: xr8.XrConfig.device().MOBILE_AND_HEADSETS })) {
          signaler.current({ type: 'incompatible' })
          return
        }
        e.xr8 = xr8
        // Reconnaissance des cibles + SLAM (le suivi de l'environnement garde l'animation en place).
        // Échelle « responsive » : le suivi démarre aussitôt (l'échelle « absolute » exige un calibrage et
        // laissait le suivi « limité »). La caméra étant posée à 1,6 m du sol, les unités restent proches du mètre.
        xr8.XrController.configure({ imageTargetData: cibles, disableWorldTracking: false, enableLighting: true, scale: 'responsive' })
        xr8.CanvasScreenshot.configure({ maxDimension: 1620, jpgCompression: 88 })
        xr8.addCameraPipelineModules([
          xr8.GlTextureRenderer.pipelineModule(), // image de la caméra
          xr8.Threejs.pipelineModule(), // scène Three.js pilotée par le moteur
          xr8.XrController.pipelineModule(), // reconnaissance d'image et SLAM
          xr8.CanvasScreenshot.pipelineModule(), // photo
          moduleScene,
        ])
        retablirObjectif = imposerObjectif(objectif)
        xr8.run({ canvas, allowedDevices: xr8.XrConfig.device().MOBILE_AND_HEADSETS })
        demarre = true
      })
      .catch((err: Error) => !annule && signaler.current({ type: 'erreur', message: err.message }))

    return () => {
      annule = true
      window.clearTimeout(minuteurQr)
      arreterBoussole()
      e.suivi.abandonner()
      observateur.disconnect()
      if (demarre && e.xr8) {
        e.xr8.stop()
        e.xr8.clearCameraPipelineModules()
      }
      retablirObjectif?.()
      liberer?.()
      e.xr8 = null
      e.pose = null
      e.attente = null
      e.spectacleEnAttente = null
    }
    // Le moteur n'est redémarré que si le modèle ou les cibles changent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animation.modeleUrl, animation.clipIndice, animation.lecture, cleCibles])

  return (
    <div className="scene-ra" ref={conteneur}>
      <div className="cadre-ra" ref={cadre} style={{ transform: `translate(-50%, -50%) scale(${zoom})` }}>
        <canvas ref={canevas} className="canevas-ra" />
      </div>
    </div>
  )
}
