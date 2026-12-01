import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { capVers, dansZone as estDansZone, distanceM, formaterDistance } from '../../commun/geo'
import { useLangue } from '../../commun/i18n'
import { Icone } from '../../commun/Icone'
import { Logo } from '../../commun/Logo'
import type { Lieu } from '../../commun/types'
import { useDonneesPubliques } from '../donneesPubliques'
import { Consignes } from '../composants/Consignes'
import { CoucheModale, EnteteFeuille } from '../composants/Couche'
import { BoutonLangue } from '../composants/Feuilles'
import { NavBas } from '../composants/NavBas'
import { usePosition } from '../contexte/position'
import { useCap } from '../hooks/cap'
import { useCamera } from '../hooks/capteurs'
import { cheminAffiche, useLecteurQr } from '../hooks/lecteurQr'
import { demanderCapteursMouvement } from '../ra/boussole'
import { animationsDuLieu, lieuxVisibles, marquerConsignesVues } from '../utils'

/** Spectacles signalés dans l'image s'ils sont à moins de cette distance (ou dans leur rayon). */
const DISTANCE_INDICE_M = 1500
/** Spectacles montrés en même temps, au plus : la caméra doit rester visible. */
const NB_MAX = 4
/** Champ horizontal approximatif de la caméra arrière, téléphone tenu droit (image recadrée plein écran). */
const CHAMP_DEG = 50
/** Zoom maximal de l'image (pincement à deux doigts). */
const ZOOM_MAX = 4

/** Écart signé (−180° à 180°) entre deux caps. */
const ecartCap = (de: number, vers: number) => ((vers - de + 540) % 360) - 180

/** Retour à la page précédente, ou à la carte si le scanner a été ouvert directement (lien, favori). */
function useRetour() {
  const navigate = useNavigate()
  const { key } = useLocation()
  return () => (key === 'default' ? navigate('/') : navigate(-1))
}

/**
 * Onglet « Scanner » : la caméra s'ouvre aussitôt, en plein écran. Elle lit le QR code d'une affiche
 * (qui ouvre son animation, comme avec l'appareil photo du téléphone) et repère les spectacles autour du
 * visiteur. Les indications sont discrètes et posées dans
 * l'image, comme en réalité augmentée : une étiquette flotte dans la direction de chaque spectacle proche
 * (boussole), une flèche au bord de l'écran montre ceux qui sont hors du champ. Sans caméra, la page
 * propose les spectacles à ouvrir directement.
 */
export default function PageScanner() {
  const [params] = useSearchParams()
  const retour = useRetour()
  // « Revoir les consignes » (menu Plus) : elles s'affichent avant d'ouvrir la caméra.
  const [consignes, setConsignes] = useState(params.get('consignes') === '1')
  const [essai, setEssai] = useState(0)
  if (consignes)
    return (
      <Consignes
        onRetour={retour}
        onTerminer={() => {
          // Dans le clic : la boussole de l'iPhone est autorisée pendant le geste du visiteur.
          void demanderCapteursMouvement()
          marquerConsignesVues()
          setConsignes(false)
        }}
      />
    )
  return <ScannerCamera key={essai} onReessayer={() => setEssai((n) => n + 1)} />
}

function ScannerCamera({ onReessayer }: { onReessayer: () => void }) {
  const { t } = useLangue()
  const retour = useRetour()
  const navigate = useNavigate()
  const { etat: etatCam, flux } = useCamera(true)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  /** QR code lu qui n'est pas celui d'une affiche : message bref, puis la lecture continue. */
  const [qrInconnu, setQrInconnu] = useState(false)
  useLecteurQr(video, etatCam === 'active', (texte) => {
    const chemin = cheminAffiche(texte)
    if (chemin) navigate(chemin)
    else setQrInconnu(true)
  })
  useEffect(() => {
    if (!qrInconnu) return
    const id = window.setTimeout(() => setQrInconnu(false), 3500)
    return () => window.clearTimeout(id)
  }, [qrInconnu])
  // La caméra remplit tout l'écran, sans zoom supplémentaire ; le visiteur zoome en pinçant l'écran.
  const [zoom, setZoom] = useState(1)
  const pincement = useRef<{ distance: number; zoom: number } | null>(null)
  const ecart = (l: React.TouchList) => Math.hypot(l[0].clientX - l[1].clientX, l[0].clientY - l[1].clientY)

  useEffect(() => {
    if (!video || !flux) return
    video.srcObject = flux
    void video.play().catch(() => {})
  }, [video, flux])

  if (etatCam === 'refusee' || etatCam === 'absente') return <ScannerSansCamera refus={etatCam === 'refusee'} onReessayer={onReessayer} />

  return (
    <div
      className="page ecran-scanner"
      onTouchStart={(e) => {
        if (e.touches.length === 2) pincement.current = { distance: ecart(e.touches), zoom }
      }}
      onTouchMove={(e) => {
        const p = pincement.current
        if (p && e.touches.length === 2) setZoom(Math.min(ZOOM_MAX, Math.max(1, (p.zoom * ecart(e.touches)) / Math.max(1, p.distance))))
      }}
      onTouchEnd={() => {
        pincement.current = null
      }}
    >
      <video ref={setVideo} className="video-scan" playsInline muted autoPlay aria-hidden="true" style={zoom > 1 ? { transform: `scale(${zoom})` } : undefined} />
      <div className="voile-scan" aria-hidden="true" />

      <div className="barre-scan">
        <button type="button" className="bouton-scan" onClick={retour} aria-label={t('scanner.quitter')}>
          <Icone nom="fermer" taille={20} />
        </button>
        <span className="titre-scan">{t('nav.scanner')}</span>
        <span className="bouton-scan vide" aria-hidden="true" />
      </div>

      {/* Petit réticule au centre : repère discret, comme dans la vue de réalité augmentée. */}
      <div className="reticule-scan" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      {etatCam === 'active' && (
        <p className={qrInconnu ? 'aide-qr-scan alerte' : 'aide-qr-scan'} role="status">
          {t(qrInconnu ? 'scanner.qrInconnu' : 'scanner.visezQr')}
        </p>
      )}

      {etatCam === 'active' ? (
        <SpectaclesAutour />
      ) : (
        <p className="puce-scan centre" role="status">
          <span className="spinner" /> {t('scanner.demarrage')}
        </p>
      )}
    </div>
  )
}

interface Repere {
  l: Lieu
  d: number
  cap: number
  surPlace: boolean
}

/**
 * Spectacles en cours autour du visiteur, posés dans l'image : avec la boussole, une étiquette flotte dans
 * leur direction (les plus proches plus bas, comme au sol) ; sans boussole, de petites puces en bas de
 * l'écran. Dans le rayon d'un spectacle, son étiquette passe en cyan et le lance d'un geste.
 */
function SpectaclesAutour() {
  const { t } = useLangue()
  const navigate = useNavigate()
  const etat = useDonneesPubliques()
  const position = usePosition()
  const cap = useCap(true)
  const [boussoleDemandee, setBoussoleDemandee] = useState(false)
  // iPhone : la boussole s'autorise d'un geste (si les consignes n'ont pas été vues dans cette visite).
  const boussoleAAutoriser = typeof (window.DeviceOrientationEvent as unknown as { requestPermission?: unknown } | undefined)?.requestPermission === 'function'

  // La position est demandée dès l'ouverture : sans elle, impossible de situer les spectacles.
  const { etat: etatPosition, demander } = position
  useEffect(() => {
    if (etatPosition === 'inconnu') demander()
  }, [etatPosition, demander])

  const reperes = useMemo<Repere[]>(() => {
    const ici = position.coords
    if (!ici) return []
    return lieuxVisibles(etat)
      .filter((l) => animationsDuLieu(etat, l.id).active)
      .map((l) => {
        const d = distanceM(ici, l)
        return { l, d, cap: capVers(ici, l), surPlace: estDansZone(ici, l, position.precisionM) }
      })
      .filter((x) => x.d <= Math.max(x.l.rayonM, DISTANCE_INDICE_M))
      .sort((a, b) => a.d - b.d)
      .slice(0, NB_MAX)
  }, [etat, position.coords, position.precisionM])

  const ouvrir = (r: Repere) => navigate(r.surPlace ? `/lieux/${r.l.id}/ra` : `/lieux/${r.l.id}`)
  const libelle = (r: Repere) => (r.surPlace ? `${t('scanner.surPlace')} · ${t('scanner.lancer')}` : formaterDistance(r.d))

  // Étiquettes dans le champ de la caméra, flèches au bord pour les autres.
  const dansChamp: (Repere & { x: number; y: number })[] = []
  const gauche: Repere[] = []
  const droite: Repere[] = []
  if (cap !== null) {
    for (const r of reperes) {
      const ecart = ecartCap(cap, r.cap)
      if (Math.abs(ecart) <= CHAMP_DEG / 2) {
        // Au-dessus du réticule : les plus proches plus bas, comme posés plus près dans la rue.
        const proche = 1 - Math.min(1, r.d / DISTANCE_INDICE_M)
        dansChamp.push({ ...r, x: Math.min(80, Math.max(20, 50 + (ecart / (CHAMP_DEG / 2)) * 40)), y: 24 + proche * 16 })
      } else (ecart < 0 ? gauche : droite).push(r)
    }
    // Deux spectacles dans la même direction : l'étiquette du plus lointain monte d'un cran.
    for (let i = 1; i < dansChamp.length; i++)
      for (let j = 0; j < i; j++)
        if (Math.abs(dansChamp[i].x - dansChamp[j].x) < 26 && Math.abs(dansChamp[i].y - dansChamp[j].y) < 7) dansChamp[i].y = dansChamp[j].y - 8
  }

  let indication: React.ReactNode = null
  if (!position.coords) {
    indication =
      position.etat === 'demande' ? (
        <p className="puce-scan" role="status">
          <span className="spinner" /> {t('carte.recherchePosition')}
        </p>
      ) : (
        <p className="puce-scan" role="status">
          <Icone nom="pin" taille={14} />
          <span>{t('scanner.positionRequise')}</span>
          <button type="button" onClick={demander}>
            {t('scanner.activerPosition')}
          </button>
        </p>
      )
  } else if (reperes.length === 0) {
    indication = (
      <p className="puce-scan" role="status">
        <Icone nom="zone" taille={14} />
        <span>{t('scanner.aucunProche')}</span>
        <button type="button" onClick={() => navigate('/')}>
          {t('ra.voirCarte')}
        </button>
      </p>
    )
  } else if (cap === null && boussoleAAutoriser && !boussoleDemandee) {
    indication = (
      <p className="puce-scan" role="status">
        <Icone nom="boussole" taille={14} />
        <button
          type="button"
          onClick={() => {
            setBoussoleDemandee(true)
            void demanderCapteursMouvement()
          }}
        >
          {t('scanner.boussole')}
        </button>
      </p>
    )
  } else if (cap !== null) {
    indication = <p className="puce-scan legere">{t('scanner.consigneAR')}</p>
  }

  return (
    <>
      {/* Étiquettes flottantes, dans la direction de chaque spectacle (boussole). */}
      {dansChamp.map((r) => (
        <button
          key={r.l.id}
          type="button"
          className={`etiquette-ar ${r.surPlace ? 'sur-place' : ''}`}
          style={{ left: `${r.x}%`, top: `${r.y}%` }}
          onClick={() => ouvrir(r)}
        >
          <span className="bulle-etiquette">
            <Icone nom={r.surPlace ? 'cube' : 'pin'} taille={13} />
            <strong>{r.l.nomCourt || r.l.nom}</strong>
            <small>{libelle(r)}</small>
          </span>
          <span className="tige-etiquette" aria-hidden="true" />
        </button>
      ))}
      {[
        { cote: 'gauche' as const, liste: gauche },
        { cote: 'droite' as const, liste: droite },
      ].map(({ cote, liste }) =>
        liste.length ? (
          <div key={cote} className={`bord-scan ${cote}`}>
            {liste.map((r) => (
              <button key={r.l.id} type="button" className={`fleche-scan ${r.surPlace ? 'sur-place' : ''}`} onClick={() => ouvrir(r)} aria-label={`${r.l.nom} · ${libelle(r)}`}>
                {cote === 'gauche' && <Icone nom="gauche" taille={14} />}
                <span>
                  <strong>{r.l.nomCourt || r.l.nom}</strong>
                  <small>{libelle(r)}</small>
                </span>
                {cote === 'droite' && <Icone nom="droite" taille={14} />}
              </button>
            ))}
          </div>
        ) : null,
      )}

      <div className="bas-scan">
        {/* Sans boussole (ordinateur, refus) : les spectacles proches en petites puces. */}
        {cap === null && reperes.length > 0 && (
          <div className="puces-spectacles" aria-label={t('scanner.proches')}>
            {reperes.map((r) => (
              <button key={r.l.id} type="button" className={`puce-spectacle ${r.surPlace ? 'sur-place' : ''}`} onClick={() => ouvrir(r)}>
                <Icone nom={r.surPlace ? 'cube' : 'pin'} taille={13} />
                <strong>{r.l.nomCourt || r.l.nom}</strong>
                <small>{libelle(r)}</small>
              </button>
            ))}
          </div>
        )}
        {indication}
        <BoutonPlusScan />
      </div>
    </>
  )
}

/** Caméra refusée ou absente : explication, nouvel essai, et ouverture directe d'un spectacle. */
function ScannerSansCamera({ refus, onReessayer }: { refus: boolean; onReessayer: () => void }) {
  const { t } = useLangue()

  return (
    <div className="page page-defilante page-scanner">
      <div className="entete-mobile">
        <Logo forme="rectangle" variante="clair" hauteur={34} />
        <BoutonLangue />
      </div>
      <main>
        <div className="sans-camera">
          <span className="icone-erreur">
            <Icone nom="appareil" taille={28} />
          </span>
          <h1>{t('scanner.sansCamera')}</h1>
          <p>{refus ? t('scanner.sansCameraRefus') : t('scanner.sansCameraAbsente')}</p>
          <button type="button" className="btn btn-primaire btn-bloc" onClick={onReessayer}>
            <Icone nom="relancer" taille={17} /> {t('scanner.reessayer')}
          </button>
        </div>

        <ListeSpectacles />
      </main>
      <NavBas />
    </div>
  )
}

/**
 * Tous les spectacles, à ouvrir sans scanner : sous le bouton « Spectacles » de la caméra, et sur l'écran
 * sans caméra. Les plus proches d'abord quand la position est connue.
 */
function ListeSpectacles({ onChoix }: { onChoix?: () => void }) {
  const { t, tr } = useLangue()
  const navigate = useNavigate()
  const etat = useDonneesPubliques()
  const { coords, precisionM } = usePosition()
  const lieux = useMemo(() => {
    const liste = lieuxVisibles(etat)
    return coords ? [...liste].sort((a, b) => distanceM(coords, a) - distanceM(coords, b)) : liste
  }, [etat, coords])
  const ouvrir = (chemin: string) => {
    onChoix?.()
    navigate(chemin)
  }

  return (
    <>
      <h2 className="sous-titre-section">{t('scanner.sectionMonuments', { n: lieux.length })}</h2>
      {lieux.map((l) => {
        const { active } = animationsDuLieu(etat, l.id)
        const distance = coords ? distanceM(coords, l) : null
        // L'animation n'est lancée que dans le rayon du lieu ; ailleurs (ou sans spectacle), sa fiche s'ouvre.
        const dansZone = !!active && estDansZone(coords, l, precisionM)
        return (
          <button key={l.id} type="button" className="choix-scan" onClick={() => ouvrir(dansZone ? `/lieux/${l.id}/ra` : `/lieux/${l.id}`)}>
            {l.image ? <img src={l.image} alt="" /> : <span className="icone-choix"><Icone nom="pin" taille={24} /></span>}
            <div>
              <strong>{l.nom}</strong>
              <small>
                {active ? active.titre : t('carte.aucunSpectacle')} · {tr(l.categorie)}
                {distance !== null && ` · ${formaterDistance(distance)}`}
              </small>
              {active && <small className={dansZone ? 'dans-zone' : ''}>{dansZone ? t('carte.dansZone') : t('carte.horsZone', { r: l.rayonM })}</small>}
            </div>
            <Icone nom={dansZone ? 'scan' : 'droite'} taille={18} />
          </button>
        )
      })}
    </>
  )
}

/** Bouton « Spectacles » de la caméra : tous les spectacles dans une feuille. */
function BoutonPlusScan() {
  const { t } = useLangue()
  const [ouvert, setOuvert] = useState(false)
  const fermer = useCallback(() => setOuvert(false), [])
  return (
    <>
      <button type="button" className="bouton-plus-scan" onClick={() => setOuvert(true)} aria-haspopup="dialog">
        <span aria-hidden="true">
          <Icone nom="plus" taille={16} epaisseur={2.6} />
        </span>
        {t('scanner.plus')}
      </button>
      <CoucheModale ouverte={ouvert} onFermer={fermer} etiquette={t('scanner.plus')}>
        <EnteteFeuille titre={t('scanner.plus')} onFermer={fermer} libelleFermer={t('commun.fermer')} />
        <p className="feuille-intro">{t('scanner.plusAide')}</p>
        <div className="liste-plus-scan">
          <ListeSpectacles onChoix={fermer} />
        </div>
      </CoucheModale>
    </>
  )
}
