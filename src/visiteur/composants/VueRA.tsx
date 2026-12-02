import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DELAI_AFFICHE_NON_RECONNUE_S, PLACEMENT_LIEU_DEFAUT, REGLAGE_AFFICHE_RA_DEFAUT } from '../../commun/constantes'
import { aProximite, capVers, dansZone as estDansZone, distanceM, margeZoneM } from '../../commun/geo'
import { useLangue } from '../../commun/i18n'
import { Icone } from '../../commun/Icone'
import { animationActive, compterLancement } from '../../commun/store'
import { animationsDuLieu } from '../utils'
import type { Affiche, Animation, CibleImage, Lieu, PlacementGps } from '../../commun/types'
import { usePosition } from '../contexte/position'
import { AfficheAvecQr, QR_DEFAUT } from '../../commun/AfficheQr'
import { geometrieAffiche } from '../../commun/impression'
import { useCamera, useLuminosite } from '../hooks/capteurs'
import { appareilMobile } from '../ra/moteur'
import { demanderCapteursMouvement } from '../ra/boussole'
import { ouvrirQuickLook, preparerUsdz, quickLookDisponible } from '../ra/quickLook'
import { partagerPhoto, photoAnimation } from '../services/photo'
import { useDonneesPubliques } from '../donneesPubliques'
import { arreterSon, couperSon, estMuet, jouerFichier } from '../services/son'
import { useCap } from '../hooks/cap'
import { CoucheModale, EnteteFeuille } from './Couche'
import { FormulaireSignalement, type CibleSignalement } from './FormulaireSignalement'
import { FlecheBord, GuideBoussole } from './GuideDirection'
import type { CommandesScene, CoteDirection, EvenementScene } from './SceneRA'

type Phase = 'recherche' | 'detecte' | 'echec' | 'fin'

// Three.js et le moteur 8th Wall ne sont chargés qu'à l'ouverture de la caméra (section 9.2).
const SceneRA = lazy(() => import('./SceneRA'))
const SceneWebXR = lazy(() => import('./SceneWebXR'))
const ModeleSimule = lazy(() => import('./ModeleSimule'))

/** Aperçu simulé (ordinateur, caméra refusée) : l'animation démarre sans reconnaissance. */
const DELAI_SIMULATION_MS = 800
/** Affiche sans cible de reconnaissance : l'animation est posée devant le visiteur. */
const DELAI_SANS_CIBLE_MS = 1500
/** Zoom maximal de l'affichage (agrandissement de l'image de la caméra). */
const ZOOM_MAX = 4
/**
 * Spectacle : délai entre la caméra prête et l'apparition, le temps que le suivi de l'environnement
 * (SLAM) démarre ; le spectacle est ensuite posé droit devant le visiteur.
 */
const DELAI_APPARITION_MS = 1200
/** Spectacle en attente (caméra pas encore prête, visiteur qui entre dans la zone) : nouvel essai. */
const INTERVALLE_ESSAI_MS = 1000
/** Spectacle : durée d'affichage du titre (lieu, nom, catégorie) avant qu'il ne s'efface (audit du 01/12). */
const DUREE_TITRE_MS = 3000
/** Panneau de diagnostic technique : adresse de la page avec « ?diag » (essais sur le terrain). */
const DIAGNOSTIC = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag')

/**
 * Expérience de réalité augmentée (affiche ou spectacle). Sur smartphone, le moteur 8th Wall reconnaît
 * l'affiche et y pose l'animation 3D ; le SLAM la garde en place dans l'environnement du visiteur. Sans
 * reconnaissance : conseils, puis pose devant le visiteur. Spectacle (mode « monument ») : dès que le
 * GPS place le visiteur dans la zone du lieu (rayon réglé dans le back-office, marge GPS comprise),
 * l'animation est posée à ses coordonnées géographiques (atelier spectacle), à sa taille et à sa hauteur :
 * le GPS et la boussole la convertissent dans le repère du suivi (ra/ancrageGps.ts), puis elle reste fixe
 * dans le décor. Le GPS d'un téléphone (±5 à 30 m en ville) et sa boussole (±5 à 20°) ne permettent pas
 * une place exacte : si elle sort de l'image, « Le voir devant moi » la repose devant le visiteur. Un
 * visiteur qui se déclare sur place (GPS faux) la voit devant lui. Sur ordinateur : aperçu simulé.
 *
 * Suites des tests utilisateurs : la caméra occupe tout l'écran (ce cadrage vaut « 1× », panneau réduit
 * au-dessus de l'image), l'animation d'affiche ne se ferme jamais d'elle-même (le visiteur choisit « Terminer
 * le spectacle », puis voit l'événement associé) et, si le visiteur se détourne du spectacle, des flèches
 * indiquent où regarder.
 */
export function VueRA({
  mode,
  lieu,
  animation,
  affiche,
  cibles = [],
  proprietaire,
  cameraAutorisee,
  sessionXr,
  surPlace: surPlaceDeclare = false,
  onQuitter,
  onVoirLieu,
  onCameraRefusee,
}: {
  mode: 'monument' | 'affiche'
  lieu: Lieu
  animation: Animation
  affiche?: Affiche
  /** Cible de reconnaissance 8th Wall du visuel de l'affiche (aucune pour un monument : placement GPS). */
  cibles?: CibleImage[]
  /** Structure propriétaire de l'affiche (partenaire ou Ville), renvoyée par l'API publique. */
  proprietaire?: string
  cameraAutorisee: boolean
  /**
   * Session WebXR (ARCore) ouverte pendant le geste du visiteur : spectacle affiché avec le calibrage
   * exact de la caméra (voir ra/sessionXr.ts). Absente : moteur 8th Wall.
   */
  sessionXr?: XRSession | null
  /** Le visiteur a déjà déclaré être sur place (carte, fiche du lieu) alors que le GPS le plaçait hors de la zone. */
  surPlace?: boolean
  onQuitter: () => void
  onVoirLieu?: () => void
  onCameraRefusee: () => void
}) {
  const { t, tr } = useLangue()
  const etat = useDonneesPubliques()
  const position = usePosition()
  const lieuVivant = etat.lieux.find((l) => l.id === lieu.id) ?? lieu // score mis à jour en direct (BF-52)

  // Moteur de RA sur smartphone ; s'il échoue (navigateur incompatible), repli sur l'aperçu simulé.
  const [moteurEnPanne, setMoteurEnPanne] = useState(false)
  const moteur = cameraAutorisee && appareilMobile() && !moteurEnPanne
  // WebXR (ARCore) pour le spectacle si la session est ouverte ; en cas d'échec, moteur 8th Wall.
  const [xrEnPanne, setXrEnPanne] = useState(false)
  const moteurXr = mode === 'monument' && cameraAutorisee && !!sessionXr && !xrEnPanne
  const xrActif = useRef(moteurXr)
  xrActif.current = moteurXr
  const commandes = useRef<CommandesScene>(null)
  const [cameraPrete, setCameraPrete] = useState(false)
  const [suiviNormal, setSuiviNormal] = useState(true)
  const [sombreMoteur, setSombreMoteur] = useState(false)
  const [modeleIndisponible, setModeleIndisponible] = useState(false)
  /** Animation hors du champ de la caméra : côté vers lequel tourner (ou lever) le téléphone. */
  const [direction, setDirection] = useState<CoteDirection | null>(null)
  // Zoom : 1 = tout le champ de la caméra, sans agrandissement. Il n'y a plus aucun zoom automatique
  // (l'image 3:4 agrandie pour remplir l'écran paraissait zoomée : retours) ; c'est le visiteur qui
  // zoome (boutons, pincement). « couverture » = zoom qui remplirait l'écran, pour borner le zoom maximal.
  const [zoom, setZoom] = useState(1)
  const [couverture, setCouverture] = useState(1)
  const base = 1
  const pincement = useRef<{ distance: number; zoom: number } | null>(null)
  const zoomMax = Math.max(ZOOM_MAX, couverture * 2)
  const borner = (z: number) => Math.min(zoomMax, Math.max(base, z))
  const zoomer = (z: number) => setZoom(borner(z))
  /** Panneau de l'affiche déplié (texte, lieu promu) ; replié, il laisse voir toute la caméra. */
  const [infos, setInfos] = useState(false)
  /** Affiche : aide « Ça ne marche pas ? » dépliée pendant la recherche. */
  const [aide, setAide] = useState(false)
  /** Affiche : message d'accueil quand l'animation apparaît (ce que l'on voit, comment interagir). */
  const [accueil, setAccueil] = useState(false)
  /** Spectacle : titre posé sur l'image à l'apparition, effacé au bout de 3 s (il cachait le spectacle). */
  const [titreVisible, setTitreVisible] = useState(false)
  /** Commandes de zoom montrées à la demande (le pincement à deux doigts marche toujours). */
  const [zoomVisible, setZoomVisible] = useState(mode === 'monument')

  // Sans moteur : caméra de la page (webcam) et modèle superposé.
  const { etat: etatCam, flux } = useCamera(cameraAutorisee && !moteur)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const image = useRef<HTMLImageElement>(null)
  /** Zone de la caméra (image et modèle 3D superposé) : sert à assembler la photo. */
  const zoneCamera = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('recherche')
  const [manuel, setManuel] = useState(false)
  const [muet, setMuet] = useState(estMuet())
  const [sousTitres, setSousTitres] = useState(false)
  /** Une animation sans son n'a pas de transcription : pas de bouton « Sous-titres » vide. */
  const aTranscription = !!(animation.transcription.fr || animation.transcription.en || animation.transcription.de).trim()
  const [photo, setPhoto] = useState<string | null>(null)
  const [cible, setCible] = useState<CibleSignalement | null>(null)
  const [cycle, setCycle] = useState(0)
  /** Mesures techniques du moteur (panneau de diagnostic). */
  const [mesures, setMesures] = useState<Record<string, string>>({})

  const simulee = !moteur && etatCam !== 'active'
  const sombreVideo = useLuminosite(video, !moteur && etatCam === 'active' && phase === 'recherche')
  const sombre = moteur ? sombreMoteur : sombreVideo
  // Habillage : tableau de score si le lieu en a un (BF-52), sinon décor lumineux.
  const theme = mode === 'affiche' ? 'affiche' : lieuVivant.equipeDomicile ? 'stade' : 'lieu'

  useEffect(() => {
    if (etatCam === 'refusee') onCameraRefusee()
  }, [etatCam, onCameraRefusee])

  useEffect(() => {
    if (video && flux) {
      video.srcObject = flux
      void video.play().catch(() => {})
    }
  }, [video, flux])

  // Webcam (sans moteur) : même principe, tout le champ visible, zoom qui remplit l'écran calculé ici.
  useEffect(() => {
    if (!video) return
    const mesurer = () => {
      if (!video.videoWidth || !video.clientWidth) return
      const p = video.videoWidth / video.videoHeight
      const [bl, bh] = [video.clientWidth, video.clientHeight]
      const [l, h] = bl / bh > p ? [bh * p, bh] : [bl, bl / p]
      setCouverture(Math.max(bl / l, bh / h))
    }
    video.addEventListener('loadedmetadata', mesurer)
    const observateur = new ResizeObserver(mesurer)
    observateur.observe(video)
    return () => {
      video.removeEventListener('loadedmetadata', mesurer)
      observateur.disconnect()
    }
  }, [video])

  /** Pincer à deux doigts pour zoomer (l'animation reste calée : caméra et 3D sont agrandies ensemble). */
  const gestesZoom = {
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 2) return
      const [a, b] = [e.touches[0], e.touches[1]]
      pincement.current = { distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), zoom }
    },
    onTouchMove: (e: React.TouchEvent) => {
      const p = pincement.current
      if (!p || e.touches.length !== 2) return
      const [a, b] = [e.touches[0], e.touches[1]]
      zoomer(p.zoom * (Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / Math.max(1, p.distance)))
    },
    onTouchEnd: () => {
      pincement.current = null
    },
  }

  const surEvenement = useCallback(
    (e: EvenementScene) => {
      switch (e.type) {
        case 'camera':
          setCameraPrete(true)
          break
        case 'camera-refusee':
          onCameraRefusee()
          break
        case 'incompatible':
        case 'erreur':
          if (e.type === 'erreur') console.warn(xrActif.current ? '[RA] WebXR :' : '[RA] moteur 8th Wall :', e.message)
          if (xrActif.current) setXrEnPanne(true)
          else setMoteurEnPanne(true)
          break
        case 'session-terminee':
          // Bouton retour d'Android pendant la réalité augmentée : la vue se ferme.
          onQuitter()
          break
        case 'modele-indisponible':
          setModeleIndisponible(true)
          break
        case 'cible-trouvee':
          // Affiche reconnue : l'animation est posée (ou recalée si elle l'était déjà).
          setPhase((p) => (p === 'recherche' || p === 'echec' ? 'detecte' : p))
          setManuel(false)
          break
        case 'suivi':
          setSuiviNormal(e.normal)
          break
        case 'lumiere':
          setSombreMoteur(e.sombre)
          break
        case 'direction':
          setDirection(e.cote)
          break
        case 'cadrage':
          setCouverture(e.couverture)
          break
        case 'diagnostic':
          if (DIAGNOSTIC) setMesures(e.infos)
          break
        case 'pose-devant':
          // Boussole absente : la scène a posé le spectacle devant le visiteur au lieu de ses coordonnées.
          setPoseSpectacle('devant')
          break
      }
    },
    [onCameraRefusee, onQuitter],
  )

  // Spectacle : position, orientation, taille et hauteur du socle réglées dans l'atelier spectacle ; sans
  // réglage, sur le point du lieu avec les valeurs par défaut (comme l'atelier, placementParDefaut).
  const regle = animation.placement
  const placement = useMemo<PlacementGps>(
    () =>
      regle
        ? { latitude: regle.latitude, longitude: regle.longitude, hauteurM: regle.hauteurM, tailleM: regle.tailleM, orientationDeg: regle.orientationDeg }
        : { latitude: lieu.latitude, longitude: lieu.longitude, ...PLACEMENT_LIEU_DEFAUT },
    // Recalculé seulement si une valeur change (l'objet de l'animation est recréé à chaque mise à jour).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [regle?.latitude, regle?.longitude, regle?.hauteurM, regle?.tailleM, regle?.orientationDeg, lieu.latitude, lieu.longitude],
  )
  const tailleSpectacleM = placement.tailleM
  const hauteurSpectacleM = placement.hauteurM
  /** Le spectacle est posé à ses coordonnées GPS ou devant le visiteur ; null avant la pose. */
  const [poseSpectacle, setPoseSpectacle] = useState<'gps' | 'devant' | null>(null)
  const distance = position.coords ? distanceM(position.coords, lieu) : null
  const marge = margeZoneM(lieu.rayonM, position.precisionM)
  /**
   * Zone du spectacle : le rayon du lieu, plus une marge pour l'imprécision du GPS. Une fois le visiteur
   * entré, la zone lui reste acquise pendant la séance : un écart passager du GPS ne fait pas disparaître
   * le spectacle et ne le renvoie pas à « Rapprochez-vous ».
   */
  const dansLaZone = estDansZone(position.coords, lieu, position.precisionM)
  const [zoneAtteinte, setZoneAtteinte] = useState(false)
  if (dansLaZone && !zoneAtteinte) setZoneAtteinte(true)
  /**
   * Visiteur qui se déclare sur place alors que le GPS le place un peu hors de la zone (erreur fréquente au
   * pied des bâtiments) : le spectacle apparaît devant lui comme dans la zone.
   */
  const [surPlace, setSurPlace] = useState(surPlaceDeclare)
  const dansZone = dansLaZone || zoneAtteinte || surPlace
  /** Hors de la zone mais près du lieu : bouton « Je suis déjà sur place ». */
  const proche = mode === 'monument' && !dansZone && aProximite(position.coords, lieu)
  /** Localisation en cours (aucune position encore) : rien n'est affirmé sur la distance au spectacle. */
  const localisation = mode === 'monument' && !position.coords && (position.etat === 'inconnu' || position.etat === 'demande')
  /** Sur le terrain (téléphone, caméra autorisée) : le spectacle n'apparaît que dans sa zone. Démo : partout. */
  const exigeZone = mode === 'monument' && cameraAutorisee && appareilMobile()
  const lancementAuto = dansZone && animation.declencheur !== 'MANUEL'
  // Hors de la zone, « Où aller ? » : cap et distance du visiteur vers le lieu du spectacle.
  const cap = useCap(mode === 'monument' && !dansZone)
  const guide = mode === 'monument' && position.coords && distance !== null ? { capCible: capVers(position.coords, lieu), distanceM: distance, hauteurM: 0 } : null
  // Smartphone sans moteur de RA, caméra ouverte : le spectacle apparaît droit devant le visiteur et reste
  // dans cette direction quand il tourne le téléphone (boussole et inclinaison).
  const accrocheTelephone = mode === 'monument' && !moteur && !simulee
  const ancrageSimule = accrocheTelephone ? { tailleM: tailleSpectacleM, hauteurM: hauteurSpectacleM, video, zoom } : undefined

  /**
   * Le GPS lui-même place le visiteur dans la zone : le spectacle est posé à ses coordonnées. Visiteur entré
   * seulement en se déclarant sur place : le GPS est faux, une pose géographique le serait aussi.
   */
  const zoneSelonGps = dansLaZone || zoneAtteinte

  /** Fait apparaître le spectacle devant le visiteur, cadré en entier dans la caméra (sans GPS ni boussole). */
  const poserDevantVisiteur = useCallback(() => {
    if (!commandes.current?.poserDansZone({ tailleM: tailleSpectacleM, hauteurM: hauteurSpectacleM })) return false
    setPoseSpectacle('devant')
    return true
  }, [tailleSpectacleM, hauteurSpectacleM])

  /**
   * Fait apparaître le spectacle : à ses coordonnées géographiques si le GPS place le visiteur dans la zone,
   * sinon devant lui. Renvoie false si la caméra n'est pas encore prête.
   */
  const faireApparaitre = useCallback(() => {
    if (zoneSelonGps) {
      if (!commandes.current?.poserGps(placement)) return false
      setPoseSpectacle('gps')
    } else if (!poserDevantVisiteur()) return false
    setPhase('detecte')
    return true
  }, [zoneSelonGps, placement, poserDevantVisiteur])

  // Démarrage de la recherche.
  useEffect(() => {
    if (phase !== 'recherche') return
    if (!moteur) {
      // Caméra du téléphone sans moteur de RA : le spectacle n'apparaît que dans sa zone, comme en RA.
      if (exigeZone && !lancementAuto) {
        const id = window.setTimeout(() => setPhase('echec'), 600)
        return () => window.clearTimeout(id)
      }
      // Aperçu simulé : l'animation apparaît dès que la vue est prête (le QR code ou le GPS a déclenché l'expérience).
      const id = window.setTimeout(() => setPhase('detecte'), DELAI_SIMULATION_MS)
      return () => window.clearTimeout(id)
    }
    if (!cameraPrete) return
    // Affiche sans cible (visuel trop petit) : l'animation est posée devant le visiteur.
    if (mode === 'affiche' && !cibles.length) {
      const id = window.setTimeout(() => commandes.current?.poserDevant() && setPhase('detecte'), DELAI_SANS_CIBLE_MS)
      return () => window.clearTimeout(id)
    }
    // Spectacle : dans la zone, il apparaît de lui-même devant le visiteur (ou à son geste s'il se lance à
    // la main) ; hors de la zone, la carte d'invite indique où aller.
    if (mode === 'monument') {
      const id = window.setTimeout(() => (lancementAuto && faireApparaitre()) || setPhase('echec'), lancementAuto ? DELAI_APPARITION_MS : 600)
      return () => window.clearTimeout(id)
    }
    // Affiche non reconnue dans le délai (affiche vue en partie, projetée, abîmée, à contre-jour…) : le QR
    // code scanné prouve que le visiteur est devant elle, l'animation est donc posée devant lui sans
    // qu'il ait à chercher un bouton. Le moteur continue de chercher l'affiche : s'il la reconnaît
    // ensuite, l'animation vient se caler dessus. Caméra pas encore prête : conseils et bouton de repli.
    const id = window.setTimeout(
      () => setPhase(commandes.current?.poserDevant() ? 'detecte' : 'echec'),
      DELAI_AFFICHE_NON_RECONNUE_S * 1000,
    )
    return () => window.clearTimeout(id)
  }, [phase, cycle, moteur, cameraPrete, mode, cibles.length, exigeZone, lancementAuto, faireApparaitre])

  // Visiteur qui entre dans la zone pendant la séance, ou caméra pas encore prête : le spectacle apparaît
  // dès que possible, sans geste à faire (sauf spectacle à lancement manuel).
  useEffect(() => {
    if (mode !== 'monument' || phase !== 'echec' || !lancementAuto) return
    if (!moteur) {
      const id = window.setTimeout(() => setPhase('detecte'), 400)
      return () => window.clearTimeout(id)
    }
    if (!cameraPrete) return
    const id = window.setInterval(() => faireApparaitre(), INTERVALLE_ESSAI_MS)
    return () => window.clearInterval(id)
  }, [mode, phase, moteur, cameraPrete, lancementAuto, faireApparaitre])

  // Position du visiteur : demandée à l'ouverture si elle ne l'a jamais été (lien direct, QR code) ;
  // sans elle, impossible de savoir s'il est dans la zone du spectacle.
  const { etat: etatPosition, demander: demanderPosition } = position
  useEffect(() => {
    if (mode === 'monument' && etatPosition === 'inconnu') demanderPosition()
  }, [mode, etatPosition, demanderPosition])

  // Animation : son, statistique anonyme de lancement, puis fin.
  useEffect(() => {
    if (phase !== 'detecte') return
    compterLancement(animation.id, mode === 'affiche' ? 'AFFICHE' : manuel ? 'MANUEL' : 'MONUMENT')
    // Son importé avec l'animation (facultatif), joué en boucle pendant sa durée.
    if (animation.sonUrl) jouerFichier(animation.sonUrl, animation.lecture !== 'UNE_FOIS')
    // C'est le visiteur qui met fin au spectacle (« Terminer »), jamais un minuteur, pour une affiche comme
    // pour un monument (audit du 01/12 : « c'est le visiteur qui arrête le spectacle, je ne veux pas de temps »).
    return () => arreterSon()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, animation.id, animation.dureeS, animation.sonUrl, mode, cycle])

  /** Affiche : le visiteur termine le spectacle ; l'événement associé s'affiche, puis la carte (page principale). */
  const terminer = useCallback(() => {
    setAccueil(false)
    setSousTitres(false)
    setPhase('fin')
  }, [])

  // Affiche : à la première apparition, un court message explique ce qui se passe et comment interagir.
  const accueilVu = useRef(false)
  useEffect(() => {
    if (mode !== 'affiche' || phase !== 'detecte' || accueilVu.current) return
    accueilVu.current = true
    setAide(false)
    setAccueil(true)
  }, [mode, phase])
  useEffect(() => {
    if (!accueil) return
    const id = window.setTimeout(() => setAccueil(false), 7000)
    return () => window.clearTimeout(id)
  }, [accueil])

  // Titre du spectacle : montré à chaque apparition (et relance), effacé 3 s plus tard.
  useEffect(() => {
    if (phase !== 'detecte') return setTitreVisible(false)
    setTitreVisible(true)
    const id = window.setTimeout(() => setTitreVisible(false), DUREE_TITRE_MS)
    return () => window.clearTimeout(id)
  }, [phase, cycle])

  useEffect(() => () => arreterSon(), [])

  const relancer = useCallback(() => {
    // Spectacle posé à ses coordonnées : il repart du début à sa place. Posé devant le visiteur : replacé
    // devant lui, qui a pu se déplacer ou se tourner depuis.
    if (mode === 'monument' && poseSpectacle === 'devant') poserDevantVisiteur()
    setCycle((c) => c + 1)
    setPhase('detecte')
  }, [mode, poseSpectacle, poserDevantVisiteur])

  const reessayer = useCallback(() => {
    setManuel(false)
    setCycle((c) => c + 1)
    setPhase('recherche')
  }, [])

  /** Affiche non reconnue : l'animation est posée devant le visiteur, dans son environnement. */
  function poserIci() {
    if (!moteur) return relancer()
    if (commandes.current?.poserDevant()) setPhase('detecte')
  }

  /** Spectacle lancé par le visiteur, dans la zone : à ses coordonnées, ou devant lui (voir faireApparaitre). */
  function lancerDansZone() {
    setManuel(true)
    if (!moteur) return relancer()
    faireApparaitre()
  }

  function basculerSon() {
    couperSon(!muet)
    setMuet(!muet)
  }

  /** Photo : uniquement l'image de la caméra et l'animation 3D, sans texte ni décor, tout le champ. */
  async function prendrePhoto() {
    // RA : image de la caméra et scène 3D assemblées par le moteur, dans le téléphone.
    if (moteur) {
      const capture = await commandes.current?.photo()
      if (capture) setPhoto(capture)
      return
    }
    const fondPhoto = simulee ? image.current : video
    const vue = zoneCamera.current
    const canevasModele = vue?.querySelector<HTMLCanvasElement>('.modele-ra canvas') ?? null
    const resultat = photoAnimation(fondPhoto, canevasModele, { largeur: vue?.clientWidth ?? 0, hauteur: vue?.clientHeight ?? 0 }, simulee ? 1 : zoom, simulee)
    if (resultat) setPhoto(resultat)
  }

  const libellePhase =
    phase === 'recherche'
      ? moteur && !cameraPrete
        ? t('ra.demarrage')
        : mode === 'affiche'
          ? t('affiche.recherche')
          : dansZone
            ? t('ra.dansZone')
            : t('ra.recherchePosition')
      : phase === 'echec'
        ? mode === 'monument'
          ? dansZone
            ? t('ra.dansZone')
            : localisation
              ? t('ra.recherchePosition')
              : t('ra.loinDuMonument')
          : t('ra.nonReconnu')
        : phase === 'fin'
          ? t('ra.fin')
          : mode === 'affiche'
            ? t('affiche.detectee')
            : t('ra.detecte')

  const signaler = () =>
    setCible(
      mode === 'affiche' && affiche
        ? { afficheId: affiche.id, nom: `Affiche « ${affiche.nom} »` }
        : { animationId: animation.id, nom: `${animation.titre} — ${lieu.nomCourt}` },
    )

  const enAnimation = phase === 'detecte' || phase === 'fin'
  // Affiche imprimée (format, image) : taille de la cible et place du QR code sur l'affiche.
  const geometrieImprimee = useMemo(
    () => (affiche?.image ? geometrieAffiche(affiche.format, affiche.image.largeur, affiche.image.hauteur) : undefined),
    [affiche?.format, affiche?.image],
  )

  // iPhone / iPad (Safari, sans WebXR AR) : AR Quick Look, la réalité augmentée d'iOS. Le USDZ est créé
  // dans le téléphone à partir du GLB dès l'ouverture de la vue, pour que le bouton l'ouvre aussitôt.
  // Sur Android, quickLookDisponible() est faux : rien n'est affiché ni téléchargé (WebXR, 8th Wall).
  const quickLook = quickLookDisponible() && !!animation.modeleUrl
  const tailleQuickLookM =
    mode === 'monument'
      ? tailleSpectacleM
      : (animation.reglageAffiche?.taille ?? REGLAGE_AFFICHE_RA_DEFAUT.taille) * (geometrieImprimee ?? geometrieAffiche('A3')).hauteurCible
  const [usdz, setUsdz] = useState<Blob | 'erreur' | null>(null)
  useEffect(() => {
    if (!quickLook) return
    let actif = true
    setUsdz(null)
    preparerUsdz(animation, tailleQuickLookM).then(
      (fichier) => actif && setUsdz(fichier),
      (erreur: unknown) => {
        console.warn('Quick Look : conversion du modèle impossible', erreur)
        if (actif) setUsdz('erreur')
      },
    )
    return () => {
      actif = false
    }
  }, [quickLook, animation, tailleQuickLookM])

  // ---------------------------------------------------------------- rendu

  const flux_ = (
    <div className="flux-camera" ref={zoneCamera} {...gestesZoom}>
      {moteurXr && sessionXr ? (
        <Suspense fallback={null}>
          <SceneWebXR
            session={sessionXr}
            animation={animation}
            recherche={phase === 'recherche' || phase === 'echec'}
            cycle={cycle}
            gps={position.mesure}
            commandes={commandes}
            onEvenement={surEvenement}
          />
        </Suspense>
      ) : moteur ? (
        <Suspense fallback={<div className="video-camera fond-simule" />}>
          <SceneRA
            animation={animation}
            cibles={cibles}
            mode={mode}
            hauteurCibleM={geometrieImprimee?.hauteurCible}
            qr={affiche && geometrieImprimee ? { code: affiche.codeQr, placement: affiche.qr ?? QR_DEFAUT, geometrie: geometrieImprimee } : undefined}
            recherche={phase === 'recherche' || phase === 'echec'}
            cycle={cycle}
            zoom={zoom}
            gps={mode === 'monument' ? position.mesure : null}
            commandes={commandes}
            onEvenement={surEvenement}
          />
        </Suspense>
      ) : !simulee ? (
        <video ref={setVideo} playsInline muted autoPlay className="video-camera champ-complet" style={{ transform: `scale(${zoom})` }} />
      ) : mode === 'affiche' ? (
        <>
          {lieu.image ? <img ref={image} src={lieu.image} alt="" className="video-camera floue" /> : <div className="video-camera fond-simule" />}
          <AfficheMaquette affiche={affiche} anime={enAnimation} />
        </>
      ) : lieu.image ? (
        <img ref={image} src={lieu.image} alt="" className="video-camera" />
      ) : (
        <div className="video-camera fond-simule" />
      )}
      <div className="vignette-camera" />
      {!moteur && enAnimation && (
        <Suspense fallback={null}>
          <ModeleSimule animation={animation} cycle={cycle} ancrage={ancrageSimule} onDirection={accrocheTelephone ? setDirection : undefined} />
        </Suspense>
      )}
      {modeleIndisponible && <span className="erreur-modele-ra">{t('ra.modeleIndisponible')}</span>}
    </div>
  )

  const barreHaut = (
    <div className="barre-ra">
      <button type="button" onClick={onQuitter} aria-label={t('ra.fermer')}>
        <Icone nom="fermer" taille={19} />
      </button>
      <span className={`statut-ra ${phase}`} role="status">
        {phase === 'recherche' && <span className="point-pulse" />}
        {libellePhase}
      </span>
      <div className="barre-ra-droite">
        {aTranscription && (
          <button type="button" onClick={() => setSousTitres(!sousTitres)} aria-pressed={sousTitres} aria-label={t('ra.sousTitres')} className={sousTitres ? 'actif' : ''}>
            <Icone nom="sousTitres" taille={18} />
          </button>
        )}
        <button type="button" onClick={basculerSon} aria-pressed={muet} aria-label={muet ? t('ra.muet') : t('ra.son')}>
          <Icone nom={muet ? 'muet' : 'son'} taille={18} />
        </button>
      </div>
    </div>
  )

  const reperes = phase === 'recherche' && (
    <>
      <div className={`reperes ${mode}`} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className={`ligne-scan ${mode}`} aria-hidden="true" />
    </>
  )

  /** Panneau de diagnostic technique (adresse avec ?diag). */
  const panneauDiagnostic = DIAGNOSTIC && (
    <dl className="diagnostic-ra">
      {Object.entries({
        moteur: moteurXr ? 'WebXR (ARCore)' : moteur ? '8th Wall' : simulee ? 'simulé' : moteurEnPanne ? 'repli (moteur en panne)' : 'repli',
        phase,
        // Coordonnées à 6 décimales (≈ 0,1 m) : mesure brute du GPS, position lissée de la carte, point du spectacle.
        'gps brut': position.mesure
          ? `${position.mesure.coords.latitude.toFixed(6)}, ${position.mesure.coords.longitude.toFixed(6)} ±${position.mesure.precisionM.toFixed(1)} m (il y a ${((performance.now() - position.mesure.instant) / 1000).toFixed(1)} s)`
          : 'aucune mesure',
        'gps lissé': position.coords ? `${position.coords.latitude.toFixed(6)}, ${position.coords.longitude.toFixed(6)} ±${position.precisionM?.toFixed(1) ?? '?'} m` : `? (${position.etat})`,
        // Point de l'animation (atelier spectacle) et distance du visiteur à ce point, d'après le GPS lissé.
        animation: `${placement.latitude.toFixed(6)}, ${placement.longitude.toFixed(6)}${animation.placement ? '' : ' (point du lieu)'} · ${position.coords ? `à ${distanceM(position.coords, placement).toFixed(0)} m, cap ${capVers(position.coords, placement).toFixed(0)}°` : '?'}`,
        placement: poseSpectacle === null ? 'pas encore posé' : { gps: 'à ses coordonnées (GPS + boussole)', devant: 'devant le visiteur' }[poseSpectacle],
        // Seule condition d'apparition du spectacle : être dans la zone (rayon du lieu + marge GPS).
        zone: `${dansZone ? 'DANS LA ZONE' : 'hors zone'}${dansLaZone ? '' : surPlace ? ' (sur place, déclaré)' : zoneAtteinte ? ' (acquise)' : ''} · ${distance === null ? '?' : `${distance.toFixed(0)} m`} du lieu, rayon ${lieu.rayonM} m + marge ${marge.toFixed(0)} m`,
        lancement: animation.declencheur === 'MANUEL' ? 'au geste du visiteur' : 'automatique dans la zone',
        spectacle: `taille ${tailleSpectacleM} m · socle à ${hauteurSpectacleM} m du sol (${animation.placement ? 'atelier' : 'par défaut'})`,
        cap: cap === null ? '—' : `${cap.toFixed(0)}°${guide && !dansZone ? ` (lieu à ${guide.capCible.toFixed(0)}°)` : ''}`,
        ...mesures,
      }).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )

  /** Contenu d'un partenaire, et non de la Ville : dit clairement au visiteur (audit du 01/12). */
  const nomPartenaire = mode === 'affiche' ? (affiche && affiche.proprietaireId !== 'ville' ? proprietaire : undefined) : lieuVivant.partenaire

  const puces = (
    <div className="puces-ra">
      {quickLook && (
        <span className="puce-quicklook">
          {usdz === 'erreur' ? (
            t('ra.quickLookErreur')
          ) : (
            <>
              <button type="button" disabled={!usdz} aria-busy={!usdz} aria-describedby="note-quicklook" onClick={() => usdz && ouvrirQuickLook(usdz, animation.titre)}>
                <Icone nom="cube" taille={14} /> {usdz ? t('ra.quickLook') : t('ra.quickLookPreparation')}
              </button>
              {/* Quick Look pose le modèle sur le sol devant le visiteur : ni à sa place de l'atelier, ni sur l'affiche. */}
              <small id="note-quicklook" className="note-quicklook">
                {mode === 'monument' ? t('ra.quickLookNoteSpectacle') : t('ra.quickLookNoteAffiche')}
              </small>
            </>
          )}
        </span>
      )}
      {mode === 'monument' && enAnimation && nomPartenaire && (
        <span className="puce-partenaire">
          <Icone nom="utilisateurs" taille={12} /> {t('ra.spectaclePartenaire', { nom: nomPartenaire })}
        </span>
      )}
      {simulee && <span>{t('ra.camSimulee')}</span>}
      {/* Moteur de RA arrêté (capteurs de mouvement refusés…) : le modèle n'est plus qu'une image posée sur
          la caméra, sans perspective. On le dit, et on propose de réactiver la vraie réalité augmentée. */}
      {moteurEnPanne && cameraAutorisee && appareilMobile() && (
        <span className="alerte alerte-moteur">
          <Icone nom="cube" taille={12} /> {t('ra.moteurIndisponible')}
          <button
            type="button"
            onClick={() => {
              void demanderCapteursMouvement()
              setMoteurEnPanne(false)
            }}
          >
            {t('ra.reactiverRA')}
          </button>
        </span>
      )}
      {moteur && enAnimation && !suiviNormal && (
        <span className="alerte">
          <Icone nom="scan" taille={12} /> {mode === 'affiche' ? t('ra.suiviPerduAffiche') : t('ra.suiviPerduFacade')}
        </span>
      )}
      {sombre && phase === 'recherche' && (
        <span className="alerte">
          <Icone nom="soleil" taille={12} /> {t('ra.lumiere')}
        </span>
      )}
      {/* Spectacle posé à ses coordonnées mais hors de l'image (la flèche indique où se tourner) : le GPS ou
          la boussole peuvent se tromper de plusieurs mètres ; le visiteur peut le faire venir devant lui. */}
      {mode === 'monument' && moteur && enAnimation && poseSpectacle === 'gps' && direction && (
        <span className="alerte alerte-moteur">
          <Icone nom="cube" taille={12} /> {t('ra.horsImage')}
          <button type="button" onClick={poserDevantVisiteur}>
            {t('ra.voirDevant')}
          </button>
        </span>
      )}
    </div>
  )

  // WebXR : l'image de la caméra est affichée par le système, à l'échelle réelle (pas de zoom).
  const zoomPossible = !moteurXr && (moteur || !simulee)
  // Zoom affiché par rapport au plein écran : 1× au départ.
  const zoomAffiche = zoom / base
  const formaterZoom = (z: number) => `${z.toFixed(z < 10 ? 1 : 0).replace('.', ',')}×`
  const commandesZoom = zoomPossible && zoomVisible && (
    <div className="zoom-ra" role="group" aria-label={t('ra.zoom')}>
      <button type="button" onClick={() => zoomer(zoom * 1.25)} disabled={zoom >= zoomMax - 0.001} aria-label={t('ra.zoomPlus')}>
        <Icone nom="plus" taille={18} />
      </button>
      <span aria-live="polite">{formaterZoom(zoomAffiche)}</span>
      <button type="button" onClick={() => zoomer(zoom / 1.25)} disabled={zoomAffiche <= 1.001} aria-label={t('ra.zoomMoins')}>
        <Icone nom="moins" taille={18} />
      </button>
    </div>
  )

  const sousTitresBloc = sousTitres && enAnimation && aTranscription && (
    <p className="sous-titres" aria-live="polite">
      {tr(animation.transcription)}
    </p>
  )

  const feuilles = (
    <>
      <FormulaireSignalement cible={cible} onFermer={() => setCible(null)} />
      <CoucheModale ouverte={!!photo} onFermer={() => setPhoto(null)} etiquette={t('photo.titre')}>
        <EnteteFeuille titre={t('photo.titre')} onFermer={() => setPhoto(null)} libelleFermer={t('commun.fermer')} />
        {photo && <img className="apercu-photo" src={photo} alt={t('photo.titre')} />}
        <div className="actions-photo">
          <a className="btn btn-secondaire" href={photo ?? undefined} download="montbeliard-ra.jpg">
            <Icone nom="telecharger" taille={17} />
            {t('photo.enregistrer')}
          </a>
          <button type="button" className="btn btn-primaire" onClick={() => photo && void partagerPhoto(photo, animation.titre)}>
            <Icone nom="partager" taille={17} />
            {t('photo.partager')}
          </button>
        </div>
        <p className="note-photo">{t('photo.note')}</p>
      </CoucheModale>
    </>
  )

  // ---------------------------------------------------------------- mode affiche

  // Animation posée hors du cadre (le visiteur s'est détourné) : grande flèche sur le bord de l'écran.
  const flecheBord = (moteur || accrocheTelephone) && enAnimation && direction && <FlecheBord cote={direction} />

  if (mode === 'affiche') {
    // Barre du haut épurée : quitter, et seulement les réglages utiles au moment présent.
    const barreAffiche = (
      <div className="barre-ra">
        {/* Pendant le spectacle, la croix le termine : l'événement associé s'affiche avant la carte. */}
        <button type="button" onClick={phase === 'detecte' ? terminer : onQuitter} aria-label={phase === 'detecte' ? t('ra.terminer') : t('ra.fermer')}>
          <Icone nom="fermer" taille={19} />
        </button>
        <div className="barre-ra-droite">
          {zoomPossible && (
            <button type="button" onClick={() => setZoomVisible(!zoomVisible)} aria-pressed={zoomVisible} aria-label={t('ra.zoom')} className={zoomVisible ? 'actif' : ''}>
              <Icone nom="recherche" taille={18} />
            </button>
          )}
          {aTranscription && enAnimation && (
            <button type="button" onClick={() => setSousTitres(!sousTitres)} aria-pressed={sousTitres} aria-label={t('ra.sousTitres')} className={sousTitres ? 'actif' : ''}>
              <Icone nom="sousTitres" taille={18} />
            </button>
          )}
          <button type="button" onClick={basculerSon} aria-pressed={muet} aria-label={muet ? t('ra.muet') : t('ra.son')}>
            <Icone nom={muet ? 'muet' : 'son'} taille={18} />
          </button>
        </div>
      </div>
    )

    return (
      <div className="page ecran-ra ecran-affiche">
        {/* Caméra en plein écran ; les indications sont posées dessus, en bas, et prennent peu de place. */}
        <div className="zone-camera-affiche">
          {flux_}
          {barreAffiche}
          {reperes}
          {enAnimation && simulee && (
            <div className="etincelle-affiche" aria-hidden="true">
              ✦
            </div>
          )}
          {puces}
          {panneauDiagnostic}
          {flecheBord}
          {sousTitresBloc}
          {phase !== 'fin' && commandesZoom}
          {accueil && (
            <div className="accueil-ra" role="status">
              <span className="icone-accueil">
                <Icone nom="etoile" taille={20} />
              </span>
              <div>
                <strong>{t('ra.accueilTitre')}</strong>
                <p>{t('ra.accueilTexte')}</p>
              </div>
              <button type="button" onClick={() => setAccueil(false)}>
                {t('ra.compris')}
              </button>
            </div>
          )}
        </div>

        {/* Recherche de l'affiche : une seule consigne, l'aide est repliée. */}
        {(phase === 'recherche' || phase === 'echec') && (
          <section className={`bulle-ra ${phase === 'echec' ? 'echec' : ''}`} aria-live="polite">
            <h2>
              {phase === 'echec' ? (
                t('erreur.affiche.titre')
              ) : moteur && !cameraPrete ? (
                <>
                  <span className="spinner" /> {t('ra.demarrage')}
                </>
              ) : (
                <>
                  <span className="point-pulse" /> {t('affiche.cadrez')}
                </>
              )}
            </h2>
            <p>{phase === 'echec' ? t('erreur.affiche.texte') : t('affiche.conseil')}</p>
            {/* Affiche non reconnue : les deux boutons côte à côte coupaient leurs libellés (retours). Ils
                sont empilés ; le principal pose l'animation devant le visiteur, le but de l'affiche. */}
            {(aide || phase === 'echec') && (
              <div className="actions-bulle">
                <button type="button" className={`btn btn-bloc ${phase === 'echec' ? 'btn-primaire' : 'btn-secondaire'}`} onClick={poserIci} disabled={moteur && !cameraPrete}>
                  <Icone nom={moteur ? 'cube' : 'scan'} taille={17} />
                  {moteur ? t('ra.poserIci') : t('affiche.simuler')}
                </button>
                {phase === 'echec' && (
                  <button type="button" className="btn btn-secondaire btn-bloc" onClick={reessayer}>
                    <Icone nom="relancer" taille={17} />
                    {t('erreur.affiche.action')}
                  </button>
                )}
              </div>
            )}
            {phase === 'recherche' && !aide && (
              <button type="button" className="lien-aide-ra" onClick={() => setAide(true)}>
                <Icone nom="aide" taille={15} /> {t('ra.besoinAide')}
              </button>
            )}
            {phase === 'echec' && (
              <button type="button" className="lien-aide-ra" onClick={onVoirLieu}>
                <Icone nom="carte" taille={15} /> {t('ra.voirCarte')}
              </button>
            )}
          </section>
        )}

        {/* Le visiteur a terminé le spectacle : l'événement associé à l'affiche, puis la carte. */}
        {phase === 'fin' && <EvenementAssocie affiche={affiche} lieu={lieu} onContinuer={onVoirLieu ?? onQuitter} onRevoir={relancer} />}

        {/* L'animation est là : le titre, les informations à la demande, des commandes libellées. */}
        {phase === 'detecte' && (
          <section className={`panneau-affiche ${infos ? 'deplie' : ''}`} aria-live="polite">
            <button type="button" className="tete-panneau" onClick={() => setInfos(!infos)} aria-expanded={infos}>
              <span>
                {affiche?.accroche && <small>{affiche.accroche}</small>}
                <strong>{affiche?.nom ?? t('affiche.prendVie')}</strong>
                {nomPartenaire && (
                  <em className="mention-partenaire">
                    <Icone nom="utilisateurs" taille={12} /> {t('ra.affichePartenaire', { nom: nomPartenaire })}
                  </em>
                )}
              </span>
              <span className="bascule-infos">
                {infos ? t('ra.moinsInfos') : t('ra.plusInfos')}
                <Icone nom={infos ? 'bas' : 'haut'} taille={15} />
              </span>
            </button>
            {infos && (
              <div className="infos-affiche">
                {affiche?.texte && <p>{affiche.texte}</p>}
              </div>
            )}
            {/* Panneau réduit (audit du 01/12 : il prenait trop de place sur la caméra) : une seule ligne
                d'icônes, et « Terminer » à côté. C'est le visiteur qui arrête le spectacle, jamais un minuteur. */}
            <div className="commandes-affiche compactes">
              <button type="button" onClick={relancer} aria-label={t('ra.relancer')} title={t('ra.relancer')}>
                <Icone nom="relancer" taille={19} />
              </button>
              <button type="button" onClick={() => void prendrePhoto()} aria-label={t('ra.photo')} title={t('ra.photo')}>
                <Icone nom="appareil" taille={19} />
              </button>
              <button type="button" onClick={signaler} aria-label={t('ra.signaler')} title={t('ra.signaler')}>
                <Icone nom="drapeau" taille={19} />
              </button>
              <button type="button" className="btn btn-primaire terminer-spectacle" onClick={terminer} aria-label={t('ra.terminer')}>
                <Icone nom="check" taille={16} />
                {t('ra.terminerCourt')}
              </button>
            </div>
          </section>
        )}
        {feuilles}
      </div>
    )
  }

  // ---------------------------------------------------------------- mode monument

  return (
    <div className="page ecran-ra">
      {flux_}
      {barreHaut}
      {reperes}

      {enAnimation && theme === 'stade' && (
        <div className="score-ra" aria-label={`${lieuVivant.equipeDomicile} ${lieuVivant.scoreDomicile} – ${lieuVivant.scoreExterieur} ${lieuVivant.equipeExterieur}`}>
          <span>{lieuVivant.competition?.toUpperCase()}</span>
          <div>
            <b>{lieuVivant.equipeDomicile}</b>
            <strong>{lieuVivant.scoreDomicile}</strong>
            <i>–</i>
            <strong>{lieuVivant.scoreExterieur}</strong>
            <b>{lieuVivant.equipeExterieur}</b>
          </div>
          <small>{lieuVivant.minute?.toUpperCase()}</small>
        </div>
      )}
      {/* Décor lumineux de l'aperçu simulé (en RA, le modèle 3D est posé dans la scène réelle). */}
      {enAnimation && simulee && theme !== 'stade' && (
        <div className="scene-chateau" aria-hidden="true">
          <div className="arche-lumiere" />
          <span className="neige s1">❄</span>
          <span className="neige s2">❄</span>
          <span className="neige s3">❄</span>
        </div>
      )}
      {enAnimation && (
        <div className={`titre-ra ${titreVisible ? '' : 'efface'}`} aria-hidden={!titreVisible}>
          <small>{lieu.nomCourt.toUpperCase()}</small>
          <strong>{animation.titre}</strong>
          <span>{tr(lieu.categorie)}</span>
        </div>
      )}

      {puces}
      {panneauDiagnostic}
      {flecheBord}
      {sousTitresBloc}
      {commandesZoom}

      {/* Spectacle pas encore apparu. Dans la zone : il se lance (seul ou au geste du visiteur) et apparaît
          devant lui. Hors de la zone : la direction et la distance du lieu. Sans position : localisation. */}
      {phase === 'echec' && (
        <div className={`carte-echec ${!dansZone && guide ? 'avec-guide' : ''}`} role="alert">
          {!(!dansZone && guide) && (
            <span className="icone-echec">{localisation ? <span className="spinner" /> : <Icone nom={dansZone ? 'cube' : 'pin'} taille={28} />}</span>
          )}
          {dansZone ? (
            <>
              <h2>{t('ra.monumentNonReconnu')}</h2>
              <p>{t('ra.monumentNonReconnuTexte')}</p>
              <button type="button" className="btn btn-primaire btn-bloc" disabled={moteur && !cameraPrete} onClick={lancerDansZone}>
                <Icone nom="cube" taille={17} />
                {t('ra.lancerManuel')}
              </button>
            </>
          ) : localisation ? (
            <>
              <h2>{t('ra.recherchePosition')}</h2>
              <p>{t('ra.localisationTexte', { r: lieu.rayonM })}</p>
            </>
          ) : (
            <>
              <h2>{t('ra.loinDuMonument')}</h2>
              <p>{position.coords ? t('ra.horsZone', { r: lieu.rayonM }) : t('lieu.positionPourRA')}</p>
              {guide && <GuideBoussole cap={cap} {...guide} />}
              {proche && (
                <button type="button" className="btn btn-secondaire btn-bloc bouton-sur-place" onClick={() => setSurPlace(true)}>
                  <Icone nom="pin" taille={16} />
                  {t('ra.surPlace')}
                </button>
              )}
            </>
          )}
          {!dansZone && !localisation && position.etat !== 'accorde' && (
            <button type="button" className="btn btn-secondaire btn-bloc" onClick={position.demander}>
              <Icone nom="pin" taille={16} />
              {t('carte.maPosition')}
            </button>
          )}
        </div>
      )}

      {phase === 'fin' && (
        <div className="carte-echec carte-fin" role="status">
          <span className="icone-echec">
            <Icone nom="etoile" taille={28} />
          </span>
          <h2>{t('ra.fin')}</h2>
          <p>{t('ra.finTexte')}</p>
          <div className="actions-panneau">
            <button type="button" className="btn btn-secondaire" onClick={onQuitter}>
              {t('ra.voirCarte')}
            </button>
            <button type="button" className="btn btn-primaire" onClick={relancer}>
              <Icone nom="relancer" taille={17} />
              {t('ra.relancer')}
            </button>
          </div>
        </div>
      )}

      <div className="controles-ra">
        <button type="button" onClick={basculerSon} aria-pressed={muet}>
          <Icone nom={muet ? 'muet' : 'son'} taille={22} />
          <small>{muet ? t('ra.muet') : t('ra.son')}</small>
        </button>
        <button type="button" onClick={relancer} disabled={!enAnimation}>
          <Icone nom="relancer" taille={22} />
          <small>{t('ra.relancer')}</small>
        </button>
        <button type="button" className="capture" onClick={() => void prendrePhoto()} aria-label={t('ra.photo')} disabled={!enAnimation}>
          <Icone nom="appareil" taille={24} />
        </button>
        <button type="button" onClick={signaler}>
          <Icone nom="drapeau" taille={22} />
          <small>{t('ra.signaler')}</small>
        </button>
        {aTranscription && (
          <button type="button" onClick={() => setSousTitres(!sousTitres)} aria-pressed={sousTitres}>
            <Icone nom="sousTitres" taille={22} />
            <small>{t('ra.sousTitres')}</small>
          </button>
        )}
        {/* Plus de minuteur : le spectacle dure tant que le visiteur ne le termine pas. */}
        {phase === 'detecte' && (
          <button type="button" className="terminer-ra" onClick={terminer} aria-label={t('ra.terminer')}>
            <Icone nom="check" taille={22} />
            <small>{t('ra.terminerCourt')}</small>
          </button>
        )}
      </div>
      {feuilles}
    </div>
  )
}

/**
 * Fin du spectacle de l'affiche, décidée par le visiteur : l'événement auquel l'affiche invite (le spectacle
 * mis en avant, sinon celui du moment ou le prochain du lieu, avec ses dates et son adresse), puis la carte
 * centrée sur ce lieu, page principale de l'application.
 */
function EvenementAssocie({ affiche, lieu, onContinuer, onRevoir }: { affiche?: Affiche; lieu: Lieu; onContinuer: () => void; onRevoir: () => void }) {
  const { t, date } = useLangue()
  const etat = useDonneesPubliques()
  const { active, prochaines } = animationsDuLieu(etat, lieu.id)
  const misEnAvant = etat.animations.find((a) => a.id === affiche?.animationLieuId && a.statut === 'PUBLIEE' && (!a.fin || new Date(a.fin) >= new Date()))
  const spectacle = misEnAvant ?? active ?? prochaines[0]
  const enCours = !!spectacle && animationActive(spectacle)
  const quand = !spectacle
    ? null
    : enCours
      ? spectacle.fin
        ? t('agenda.jusquau', { date: date(spectacle.fin, { day: 'numeric', month: 'long' }) })
        : t('lieu.permanent')
      : t('agenda.des', { date: date(spectacle.debut, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })
  return (
    <section className="evenement-affiche" aria-labelledby="titre-evenement" aria-live="polite">
      {lieu.image && <img className="image-evenement" src={lieu.image} alt="" />}
      <div className="corps-evenement">
        <small className="surtitre-evenement">{t('ra.evenementAssocie')}</small>
        <h2 id="titre-evenement">{spectacle?.titre ?? lieu.nom}</h2>
        {lieu.partenaire && (
          <p className="ligne-evenement">
            <Icone nom="utilisateurs" taille={14} />
            <span>{t('ra.spectaclePartenaire', { nom: lieu.partenaire })}</span>
          </p>
        )}
        <p className="ligne-evenement">
          <Icone nom="pin" taille={14} />
          <span>
            {lieu.nom} · {lieu.adresse}
          </span>
        </p>
        {quand && (
          <p className="ligne-evenement">
            <Icone nom="calendrier" taille={14} />
            <span>
              {enCours && `${t('lieu.enCours')} · `}
              {quand}
            </span>
          </p>
        )}
        {affiche?.texte && <p className="texte-evenement">{affiche.texte}</p>}
        <p className="note-evenement">{t('ra.evenementSurPlace')}</p>
        <button type="button" className="btn btn-primaire btn-bloc" onClick={onContinuer}>
          <Icone nom="carte" taille={17} />
          {t('ra.continuer')}
        </button>
        <button type="button" className="btn-texte btn-bloc" onClick={onRevoir}>
          <Icone nom="relancer" taille={15} /> {t('ra.revoir')}
        </button>
      </div>
    </section>
  )
}

/** Affiche imprimée vue par la caméra simulée (maquette « poster-mock »). */
function AfficheMaquette({ affiche, anime }: { affiche?: Affiche; anime: boolean }) {
  const image = affiche?.image?.url
  if (affiche && image) {
    const ratio = affiche.image ? affiche.image.largeur / affiche.image.hauteur : 297 / 420
    return (
      <div className={`affiche-maquette importee ${anime ? 'anime' : ''}`} aria-hidden="true" style={{ aspectRatio: String(ratio), height: 'auto', width: ratio > 1 ? 250 : 168, marginLeft: ratio > 1 ? -125 : -84 }}>
        <AfficheAvecQr image={image} ratio={ratio} code={affiche.codeQr} qr={affiche.qr ?? QR_DEFAUT} nom={affiche.nom} />
      </div>
    )
  }
  return (
    <div className={`affiche-maquette ${anime ? 'anime' : ''}`} aria-hidden="true">
      <small>{affiche?.accroche}</small>
      <strong>{affiche?.nom}</strong>
      <span>{anime ? '✦ ✦ ✦' : 'Une histoire prend vie'}</span>
      <div className="faux-qr">
        <Icone nom="qr" taille={34} />
      </div>
    </div>
  )
}
