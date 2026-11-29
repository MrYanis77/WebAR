import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { useLangue } from '../../commun/i18n'
import { useDonneesPubliques } from '../donneesPubliques'
import { usePosition } from '../contexte/position'
import { Consignes } from '../composants/Consignes'
import { MessageErreur } from '../composants/MessageErreur'
import { VueRA } from '../composants/VueRA'
import { useCompatibilite } from '../hooks/capteurs'
import { appareilMobile, demanderCapteursMouvement, prechargerRA } from '../ra/moteur'
import { ouvrirSessionXr, webxrDisponible } from '../ra/sessionXr'
import { deverrouillerSon } from '../services/son'
import { animationsDuLieu, consignesVues, marquerConsignesVues, type EtatNavigationRA } from '../utils'

/**
 * Spectacle d'un lieu : dès que le visiteur est dans la zone du lieu (rayon réglé dans le back-office),
 * l'animation apparaît droit devant lui, cadrée en entier dans la caméra (taille et hauteur réglées dans
 * l'atelier spectacle), puis reste à sa place dans le décor grâce au suivi de l'environnement (SLAM).
 */
export default function PageRA() {
  const { id } = useParams()
  const { t, date } = useLangue()
  const navigate = useNavigate()
  // Visiteur qui s'est déclaré sur place (carte, fiche du lieu) : GPS qui le plaçait un peu hors de la zone.
  const surPlace = !!(useLocation().state as EtatNavigationRA | null)?.surPlace
  const etat = useDonneesPubliques()
  const position = usePosition()
  const compat = useCompatibilite()
  const [simulee, setSimulee] = useState(false)
  // Réalité augmentée WebXR (ARCore) : calibrage exact de la caméra, sur tout téléphone Android qui la
  // prend en charge. La session s'ouvre dans le clic des consignes ; sinon, moteur 8th Wall.
  const [xrPossible, setXrPossible] = useState(false)
  const [sessionXr, setSessionXr] = useState<XRSession | null>(null)
  const [xrOuverture, setXrOuverture] = useState(false)
  useEffect(() => {
    if (!compat.compatible || !appareilMobile()) return
    let actif = true
    void webxrDisponible().then((ok) => actif && setXrPossible(ok))
    return () => {
      actif = false
    }
  }, [compat.compatible])
  // Consignes toujours proposées (le dernier écran seulement si elles ont déjà été lues) : sur iPhone,
  // leur bouton est le geste qui autorise les capteurs de mouvement (SLAM) et la boussole.
  const [etape, setEtape] = useState<'consignes' | 'ra' | 'refus' | 'incompatible'>(() => (!compat.compatible ? 'incompatible' : 'consignes'))
  const lieu = etat.lieux.find((l) => l.id === id && l.actif)
  const aPrecharger = lieu ? animationsDuLieu(etat, lieu.id).active : undefined

  // Téléchargement en arrière-plan pendant les consignes : modèle 3D et son, puis le moteur 8th Wall
  // seulement si WebXR n'est pas disponible. Sur un Android avec ARCore, il n'est jamais utilisé : 6,4 Mo
  // (xr.js + xr-slam.js) étaient téléchargés pour rien (mesuré sur téléphone). En cas d'échec de WebXR à
  // l'ouverture, SceneRA le charge à la demande.
  const [modeleUrl, sonUrl] = [aPrecharger?.modeleUrl, aPrecharger?.sonUrl]
  useEffect(() => {
    if (!modeleUrl || !compat.compatible) return
    let actif = true
    prechargerRA([modeleUrl, sonUrl], { moteur: false })
    void webxrDisponible().then((xr) => actif && !xr && prechargerRA([]))
    return () => {
      actif = false
    }
  }, [modeleUrl, sonUrl, compat.compatible])
  const quitter = useCallback(() => navigate(id ? `/?lieu=${id}` : '/'), [navigate, id])
  const refus = useCallback(() => setEtape('refus'), [])

  if (etat.chargement)
    return (
      <div className="page page-centree">
        <span className="spinner" />
      </div>
    )

  if (!lieu) {
    return (
      <div className="page page-centree">
        <MessageErreur cas="retiree" onAction={() => navigate('/')} />
      </div>
    )
  }

  const { active, prochaines } = animationsDuLieu(etat, lieu.id)

  if (etape === 'incompatible') {
    return (
      <div className="page page-centree">
        <MessageErreur cas="incompatible" onAction={() => navigate(`/lieux/${lieu.id}`)} />
      </div>
    )
  }

  // Aucun spectacle en ce moment : inutile de passer par les consignes et d'ouvrir la caméra.
  if (!active) {
    const p = prochaines[0]
    return (
      <div className="page page-centree">
        <div className="message-erreur-bloc">
          <h2>{t('carte.aucunSpectacle')}</h2>
          <p>
            {t('ra.indisponible')}
            {p && ` ${t('agenda.des', { date: date(p.debut, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })} : ${p.titre}.`}
          </p>
          <button type="button" className="btn btn-primaire btn-bloc" onClick={() => navigate('/agenda')}>
            {t('erreur.expiree.action')}
          </button>
        </div>
      </div>
    )
  }

  if (etape === 'consignes') {
    return (
      <Consignes
        onRetour={() => navigate(-1)}
        etapeDepart={consignesVues() ? 2 : 0}
        onTerminer={() => {
          // Position du visiteur : c'est elle qui dit s'il est dans la zone du spectacle (demandée ici si
          // elle ne l'a pas encore été : lien direct, QR code).
          if (position.etat !== 'accorde') position.demander()
          // Dans le clic : la session WebXR et les autorisations exigent le geste du visiteur.
          if (xrPossible) {
            setXrOuverture(true)
            void ouvrirSessionXr(document.getElementById('ecran-visiteur')).then((s) => {
              setSessionXr(s)
              setXrOuverture(false)
            })
          }
          void demanderCapteursMouvement()
          deverrouillerSon()
          marquerConsignesVues()
          setEtape('ra')
        }}
      />
    )
  }

  if (etape === 'refus') {
    return (
      <div className="page page-centree colonne">
        <MessageErreur
          cas="camera"
          onAction={() => navigate(`/?lieu=${lieu.id}`)}
          secondaire={{ libelle: t('lieu.sansRA'), onClick: () => navigate(`/lieux/${lieu.id}`) }}
        />
        <button type="button" className="btn btn-texte btn-bloc" onClick={() => { setSimulee(true); setEtape('ra') }}>
          {t('ra.camSimulee')}
        </button>
      </div>
    )
  }

  // Ouverture de la session WebXR (autorisation de la caméra) : le moteur 8th Wall n'est pas démarré entre-temps.
  if (xrOuverture)
    return (
      <div className="page page-centree">
        <span className="spinner" />
      </div>
    )

  return (
    <VueRA
      key={active.id}
      mode="monument"
      sessionXr={simulee ? null : sessionXr}
      surPlace={surPlace}
      lieu={lieu}
      animation={active}
      cameraAutorisee={!simulee}
      onQuitter={quitter}
      onCameraRefusee={refus}
    />
  )
}
