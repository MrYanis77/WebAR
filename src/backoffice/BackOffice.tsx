import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Icone, type NomIcone } from '../commun/Icone'
import { Logo } from '../commun/Logo'
import { deconnexion, marquerNotificationsLues, supprimerNotifications, useEtat, useNotifications, type EtatDonnees } from '../commun/store'
import type { Role, Session } from '../commun/types'
import './backoffice.css'
import { signalementsDuPartenaire } from './session'
import { PageConnexion, PageInscription, PageMotDePasseOublie, PageReinitialisation, PageSuppressionCompte } from './pages/Acces'
import PageComptes from './pages/PageComptes'
import PageMonCompte from './pages/PageMonCompte'
import PageAffiches from './pages/PageAffiches'
import PageCharte from './pages/PageCharte'
import PageEditeurAffiche from './pages/PageEditeurAffiche'
import PageEditeurMonument from './pages/PageEditeurMonument'
import PageFichiers from './pages/PageFichiers'
import PageJournal from './pages/PageJournal'
import PageLieux from './pages/PageLieux'
import PageAnimationsMonuments from './pages/PageAnimationsMonuments'
import { PageAttributions, PageZones } from './pages/PageZones'
import PageMesSignalements from './pages/PageMesSignalements'
import PageModeration from './pages/PageModeration'
import PagePartenaires from './pages/PagePartenaires'
import PageScore from './pages/PageScore'
import PageSignalements from './pages/PageSignalements'
import PageStatistiques from './pages/PageStatistiques'
import PageTableauDeBord from './pages/PageTableauDeBord'
import PageVoirAffiche from './pages/PageVoirAffiche'

interface ElementNav {
  to: string
  libelle: string
  /** Libellé montré aux partenaires, s'il diffère. */
  libellePartenaire?: string
  icone: NomIcone
  role?: Role
  badge?: (e: EtatDonnees, s: Session) => number
  /** Sous-menu : le parent s'ouvre et se ferme, il ne mène à aucune page. */
  sous?: ElementNav[]
  /** Lien exact (n'est pas actif sur les sous-pages). */
  exact?: boolean
}

const attenteZone = (e: EtatDonnees) => e.affiches.filter((a) => a.zoneProposeeId || (!a.zoneId && a.proprietaireId !== 'ville')).length

const NAVIGATION: { groupe?: string; elements: ElementNav[] }[] = [
  { elements: [{ to: '/backoffice', libelle: 'Vue d’ensemble', icone: 'grille' }] },
  {
    groupe: 'Contenus',
    elements: [
      // Un spectacle (lieu + animation 3D) se voit sur place ; une zone d'affichage sert aux affiches.
      // Les partenaires proposent leurs spectacles ; un agent les valide (badge : propositions en attente).
      {
        to: '/backoffice/lieux',
        libelle: 'Spectacles',
        icone: 'pin',
        sous: [
          {
            to: '/backoffice/lieux',
            libelle: 'Tous les spectacles',
            libellePartenaire: 'Mes spectacles',
            icone: 'carte',
            exact: true,
            badge: (e, s) => (s.role === 'AGENT' ? e.lieux.filter((l) => l.validation === 'PROPOSE').length : 0),
          },
          { to: '/backoffice/lieux/animations', libelle: 'Animations 3D', icone: 'cube', role: 'AGENT' },
          { to: '/backoffice/lieux/nouveau', libelle: 'Créer un spectacle', libellePartenaire: 'Proposer un spectacle', icone: 'plus' },
        ],
      },
      {
        to: '/backoffice/affiches',
        libelle: 'Affiches',
        icone: 'affiche',
        sous: [
          { to: '/backoffice/affiches', libelle: 'Toutes les affiches', libellePartenaire: 'Mes affiches', icone: 'affiche', exact: true },
          { to: '/backoffice/affiches/nouvelle', libelle: 'Créer une affiche', icone: 'plus' },
          { to: '/backoffice/affiches/zones', libelle: 'Zones d’affichage', icone: 'zone', role: 'AGENT', badge: (e) => e.zones.filter((z) => z.proposePar).length },
          { to: '/backoffice/affiches/attributions', libelle: 'Zones à attribuer', icone: 'drapeau', role: 'AGENT', badge: attenteZone },
        ],
      },
      { to: '/backoffice/fichiers', libelle: 'Fichiers 3D & sons', icone: 'cube' },
    ],
  },
  {
    groupe: 'Ville',
    elements: [
      { to: '/backoffice/score', libelle: 'Score du match', icone: 'trophee', role: 'AGENT' },
    ],
  },
  {
    groupe: 'Contrôle',
    elements: [
      // Tous les comptes (agents et partenaires) : consulter, créer, modifier.
      { to: '/backoffice/comptes', libelle: 'Comptes', icone: 'utilisateurs', role: 'AGENT' },
      { to: '/backoffice/partenaires', libelle: 'Inscriptions partenaires', icone: 'check', role: 'AGENT', badge: (e) => e.partenaires.filter((p) => p.statut === 'EN_ATTENTE').length },
      { to: '/backoffice/signalements', libelle: 'Signalements', icone: 'drapeau', role: 'AGENT', badge: (e) => e.signalements.filter((s) => s.statut !== 'TRAITE').length },
      { to: '/backoffice/moderation', libelle: 'Modération', icone: 'marteau', role: 'AGENT', badge: (e) => e.decisions.filter((d) => d.reexamenDemande).length },
      { to: '/backoffice/journal', libelle: 'Journal', icone: 'historique', role: 'AGENT' },
    ],
  },
  {
    groupe: 'Mon espace',
    elements: [
      { to: '/backoffice/mes-signalements', libelle: 'Signalements reçus', icone: 'drapeau', role: 'PARTENAIRE', badge: (e, s) => signalementsDuPartenaire(e, s.partenaireId).filter((x) => x.statut !== 'TRAITE').length },
      { to: '/backoffice/charte', libelle: 'Charte d’utilisation', icone: 'bouclier', role: 'PARTENAIRE' },
      { to: '/backoffice/mon-compte', libelle: 'Mon compte', icone: 'reglages' },
    ],
  },
  { groupe: 'Suivi', elements: [{ to: '/backoffice/statistiques', libelle: 'Statistiques', icone: 'graphique' }] },
]

/** Libellés lisibles des actions du journal montrées en notification. */
const LIBELLES_NOTIF: Record<string, string> = {
  SIGNALEMENT: 'Nouveau signalement',
  INSCRIPTION: 'Inscription à vérifier',
  REEXAMEN_DEMANDE: 'Réexamen demandé',
  REPONSE_PARTENAIRE: 'Réponse d’un partenaire',
  ZONE_PROPOSEE: 'Zone d’affichage proposée',
  ZONE_ATTRIBUEE: 'Zone d’affichage attribuée',
  IMPORT_FICHIER: 'Fichier importé',
  SPECTACLE_PROPOSE: 'Spectacle proposé',
  SPECTACLE_VALIDE: 'Spectacle validé',
  SPECTACLE_REFUSE: 'Spectacle refusé',
  COMPTE_VERIFIE: 'Compte vérifié',
  COMPTE_REFUSE: 'Compte refusé',
  COMPTE_MODIFIE: 'Compte modifié',
  SUSPENSION: 'Compte suspendu',
  REACTIVATION: 'Compte réactivé',
  DECISION_MAINTENIR: 'Contenu maintenu',
  DECISION_SUSPENDRE: 'Contenu suspendu',
  DECISION_SUPPRIMER: 'Contenu retiré',
  DECISION_REACTIVER: 'Contenu réactivé',
  REEXAMEN_CLOS: 'Réexamen clos',
}
const libelleNotif = (action: string) => LIBELLES_NOTIF[action] ?? action.charAt(0) + action.slice(1).replace(/_/g, ' ').toLowerCase()

/**
 * Notifications du compte (journal filtré par l'API ; aussi envoyées par mail). La cloche montre le nombre
 * de nouvelles ; la fenêtre se ferme par sa croix (ou Échap, ou un clic ailleurs) ; chaque notification
 * se supprime, ou toutes d'un coup.
 */
function Notifications() {
  const [ouvert, setOuvert] = useState(false)
  const cadre = useRef<HTMLDivElement>(null)
  const elements = useNotifications(true).data ?? []
  const nouvelles = elements.filter((n) => n.nouvelle).length
  const fermer = () => setOuvert(false)

  useEffect(() => {
    if (!ouvert) return
    const clic = (e: MouseEvent) => cadre.current && !cadre.current.contains(e.target as Node) && fermer()
    const touche = (e: KeyboardEvent) => e.key === 'Escape' && fermer()
    document.addEventListener('mousedown', clic)
    document.addEventListener('keydown', touche)
    return () => {
      document.removeEventListener('mousedown', clic)
      document.removeEventListener('keydown', touche)
    }
  }, [ouvert])

  function basculer() {
    const suivant = !ouvert
    setOuvert(suivant)
    // À la fermeture, les notifications vues ne comptent plus comme nouvelles.
    if (!suivant && nouvelles) void marquerNotificationsLues().catch(() => {})
  }

  return (
    <div className="notifications" ref={cadre}>
      <button
        type="button"
        className={`bo-icone notif ${nouvelles ? 'active' : ''}`}
        onClick={basculer}
        aria-expanded={ouvert}
        aria-label={nouvelles ? `Notifications : ${nouvelles} nouvelle${nouvelles > 1 ? 's' : ''}` : 'Notifications'}
        title={nouvelles ? `${nouvelles} nouvelle${nouvelles > 1 ? 's' : ''} notification${nouvelles > 1 ? 's' : ''}` : 'Notifications'}
      >
        <Icone nom={nouvelles ? 'clocheActive' : 'cloche'} taille={19} />
        {nouvelles > 0 && <span className="compteur-notif">{nouvelles > 99 ? '99+' : nouvelles}</span>}
      </button>
      {ouvert && (
        <div className="popover notifs" role="dialog" aria-label="Notifications">
          <div className="tete-notifs">
            <div>
              <strong>Notifications{nouvelles ? ` · ${nouvelles} nouvelle${nouvelles > 1 ? 's' : ''}` : ''}</strong>
              <small>Également envoyées par mail</small>
            </div>
            <button
              type="button"
              className="fermer-notifs"
              aria-label="Fermer les notifications"
              onClick={() => {
                setOuvert(false)
                if (nouvelles) void marquerNotificationsLues().catch(() => {})
              }}
            >
              <Icone nom="fermer" taille={18} />
            </button>
          </div>
          <ul>
            {elements.map((j) => (
              <li key={j.id} className={j.nouvelle ? 'nouvelle' : ''}>
                <span className="point" />
                <div>
                  <b>{libelleNotif(j.action)}</b> — {j.objet}
                  <small>
                    {j.auteur} · {new Date(j.date).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </small>
                </div>
                <button type="button" className="supprimer-notif" aria-label={`Supprimer la notification « ${libelleNotif(j.action)} — ${j.objet} »`} title="Supprimer" onClick={() => void supprimerNotifications(j.id)}>
                  <Icone nom="poubelle" taille={14} />
                </button>
              </li>
            ))}
            {elements.length === 0 && <li className="vide-notifs">Aucune notification.</li>}
          </ul>
          {elements.length > 1 && (
            <div className="pied-notifs">
              <button type="button" className="btn btn-texte petit" onClick={() => void supprimerNotifications()}>
                <Icone nom="poubelle" taille={13} /> Tout supprimer
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function LienNav({ element: e, etat, session, sous = false }: { element: ElementNav; etat: EtatDonnees; session: Session; sous?: boolean }) {
  const badge = e.badge?.(etat, session) ?? 0
  return (
    <NavLink to={e.to} end={e.exact || e.to === '/backoffice'} className={sous ? 'sous-lien' : undefined}>
      <Icone nom={e.icone} taille={sous ? 15 : 18} />
      {session.role === 'PARTENAIRE' ? (e.libellePartenaire ?? e.libelle) : e.libelle}
      {badge > 0 && <b>{badge}</b>}
    </NavLink>
  )
}

/** Entrée à sous-menu : ouverte d'office quand on est dans l'une de ses pages. */
function SousMenu({ element: e, etat, session }: { element: ElementNav; etat: EtatDonnees; session: Session }) {
  const { pathname } = useLocation()
  const dedans = pathname === e.to || pathname.startsWith(`${e.to}/`)
  const [ouvert, setOuvert] = useState(dedans)
  useEffect(() => {
    if (dedans) setOuvert(true)
  }, [dedans])
  const sous = (e.sous ?? []).filter((x) => !x.role || x.role === session.role)
  const badge = sous.reduce((n, x) => n + (x.badge?.(etat, session) ?? 0), 0)
  const id = `sous-menu-${e.to.split('/').pop()}`
  return (
    <div className={`groupe-sous-menu ${dedans ? 'dedans' : ''}`}>
      <button type="button" className="parent-sous-menu" aria-expanded={ouvert} aria-controls={id} onClick={() => setOuvert(!ouvert)}>
        <Icone nom={e.icone} taille={18} />
        {e.libelle}
        {!ouvert && badge > 0 && <b>{badge}</b>}
        <Icone nom={ouvert ? 'haut' : 'bas'} taille={15} className="chevron" />
      </button>
      {ouvert && (
        <div id={id} className="liste-sous-menu">
          {sous.map((x) => (
            <LienNav key={x.to} element={x} etat={etat} session={session} sous />
          ))}
        </div>
      )}
    </div>
  )
}

function MiseEnPage({ session, children }: { session: Session; children: ReactNode }) {
  const etat = useEtat()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menuOuvert, setMenuOuvert] = useState(false)
  const partenaire = etat.partenaires.find((p) => p.id === session.partenaireId)
  const initiales = session.nom
    .split(' ')
    .map((m) => m[0])
    .join('')
    .slice(0, 2)

  useEffect(() => setMenuOuvert(false), [pathname])

  return (
    // Audit du 01/12 : l'espace partenaire a sa propre couleur (bordeaux de la charte) pour le distinguer de celui des agents.
    <div className={`bo-app ${menuOuvert ? 'menu-ouvert' : ''} ${session.role === 'PARTENAIRE' ? 'espace-partenaire' : ''}`}>
      <aside className="bo-barre">
        {/* Barre latérale sur fond encre : le logo « sombre » a exactement ce fond. */}
        <Link to="/backoffice" className="bo-logo" aria-label="Mira — back-office, vue d’ensemble">
          <Logo forme="rectangle" variante={session.role === 'PARTENAIRE' ? 'couleur' : 'sombre'} hauteur={46} decoratif />
          <small>BACK-OFFICE</small>
        </Link>
        <div className="bo-espace">
          <span>ESPACE</span>
          <div className="bo-espace-actuel">
            <i>{session.role === 'AGENT' ? 'VM' : initiales}</i>
            <div>
              <strong>{session.structure}</strong>
              <small>{session.role === 'AGENT' ? 'Agent municipal' : 'Partenaire'}</small>
            </div>
          </div>
        </div>
        <nav className="bo-nav" aria-label="Back-office">
          {NAVIGATION.map((g, gi) => {
            const elements = g.elements.filter((e) => !e.role || e.role === session.role)
            if (elements.length === 0) return null
            return (
              <div key={gi}>
                {g.groupe && <span className="bo-groupe">{g.groupe}</span>}
                {elements.map((e) =>
                  e.sous ? (
                    <SousMenu key={e.to} element={e} etat={etat} session={session} />
                  ) : (
                    <LienNav key={e.to} element={e} etat={etat} session={session} />
                  ),
                )}
              </div>
            )
          })}
        </nav>
        <Link to="/" className="bo-lien-visiteur" title="Voir ce que voient les visiteurs sur leur téléphone">
          <Icone nom="appareil" taille={18} />
          Voir l’application visiteur
        </Link>
        <div className="bo-aide">
          <Icone nom="info" taille={18} />
          <strong>Besoin d’aide ?</strong>
          <p>Les décisions et alertes sont aussi envoyées par mail. Contact : service communication de la Ville.</p>
        </div>
        <div className="bo-utilisateur">
          <span>{initiales}</span>
          <div>
            <strong>{session.nom}</strong>
            <small>{session.role === 'AGENT' ? 'Agent · double authentification' : partenaire?.secteur}</small>
          </div>
          <button
            type="button"
            className="bo-icone sombre"
            aria-label="Se déconnecter"
            onClick={() => {
              void deconnexion().finally(() => navigate('/backoffice/connexion'))
            }}
          >
            <Icone nom="sortie" taille={16} />
          </button>
        </div>
      </aside>
      <div className="bo-principal">
        <div className="bo-barre-mobile">
          <button type="button" className="bo-icone" onClick={() => setMenuOuvert(!menuOuvert)} aria-label="Menu">
            <Icone nom="menu" taille={20} />
          </button>
          <strong>
            <Logo forme="rectangle" variante="clair" hauteur={30} />
          </strong>
          <Notifications />
        </div>
        <div className="bo-notif-bureau">
          <Notifications />
        </div>
        {session.role === 'PARTENAIRE' && partenaire && !partenaire.charteAccepteeLe && !pathname.endsWith('/charte') && (
          <div className="bo-alerte">
            <Icone nom="bouclier" taille={16} />
            Acceptez la charte d’utilisation pour importer des fichiers et créer des affiches.
            <Link to="/backoffice/charte">Lire la charte</Link>
          </div>
        )}
        {children}
      </div>
      <button type="button" className="bo-voile-menu" aria-label="Fermer le menu" onClick={() => setMenuOuvert(false)} />
    </div>
  )
}

/** Ancienne page « Animations » : elle est désormais rangée avec les spectacles (mairie) ou les affiches. */
function RedirectionAnimations() {
  const { session } = useEtat()
  return <Navigate to={session?.role === 'AGENT' ? '/backoffice/lieux' : '/backoffice/affiches'} replace />
}

function PageInterdite() {
  return (
    <div className="bo-defilement">
      <div className="interdit">
        <span>
          <Icone nom="cadenas" taille={28} />
        </span>
        <h1>Accès réservé aux agents de la mairie</h1>
        <p>
          Cette page n’est pas disponible pour un compte partenaire. L’API refuse aussi ces actions côté serveur (réponse 403), même en
          contournant l’interface.
        </p>
        <Link to="/backoffice" className="btn btn-primaire">
          Retour à la vue d’ensemble
        </Link>
      </div>
    </div>
  )
}

/** Pages réservées : la session est lue auprès de l'API (cookie httpOnly) avant tout affichage. */
function Protegee({ role, sansMenu, children }: { role?: Role; sansMenu?: boolean; children: ReactNode }) {
  const { session, chargement } = useEtat()
  const { pathname } = useLocation()
  if (chargement && !session) return <div className="chargement-plein">Chargement…</div>
  if (!session) return <Navigate to="/backoffice/connexion" replace state={{ depuis: pathname }} />
  if (sansMenu) return <>{children}</>
  return <MiseEnPage session={session}>{role && session.role !== role ? <PageInterdite /> : children}</MiseEnPage>
}

export default function BackOffice() {
  useEffect(() => {
    document.title = 'Back-office — Mira'
    return () => {
      document.title = 'Mira'
    }
  }, [])
  return (
    <Routes>
      <Route path="connexion" element={<PageConnexion />} />
      <Route path="inscription" element={<PageInscription />} />
      <Route path="mot-de-passe-oublie" element={<PageMotDePasseOublie />} />
      <Route path="reinitialisation" element={<PageReinitialisation />} />
      <Route path="suppression-compte" element={<PageSuppressionCompte />} />
      <Route path="mon-compte" element={<Protegee><PageMonCompte /></Protegee>} />
      <Route path="comptes" element={<Protegee role="AGENT"><PageComptes /></Protegee>} />
      <Route index element={<Protegee><PageTableauDeBord /></Protegee>} />
      {/* Animations de spectacle : avec les spectacles ; animations d'affiche : avec les affiches. */}
      <Route path="animations" element={<Protegee><RedirectionAnimations /></Protegee>} />
      <Route path="affiches" element={<Protegee><PageAffiches /></Protegee>} />
      <Route path="affiches/zones" element={<Protegee role="AGENT"><PageZones /></Protegee>} />
      <Route path="affiches/attributions" element={<Protegee role="AGENT"><PageAttributions /></Protegee>} />
      <Route path="affiches/nouvelle" element={<Protegee><PageEditeurAffiche /></Protegee>} />
      <Route path="affiches/:id" element={<Protegee><PageEditeurAffiche /></Protegee>} />
      <Route path="affiches/:id/voir" element={<Protegee sansMenu><PageVoirAffiche /></Protegee>} />
      <Route path="fichiers" element={<Protegee><PageFichiers /></Protegee>} />
      <Route path="statistiques" element={<Protegee><PageStatistiques /></Protegee>} />
      <Route path="charte" element={<Protegee><PageCharte /></Protegee>} />
      <Route path="mes-signalements" element={<Protegee role="PARTENAIRE"><PageMesSignalements /></Protegee>} />
      <Route path="lieux" element={<Protegee><PageLieux /></Protegee>} />
      <Route path="lieux/animations" element={<Protegee role="AGENT"><PageAnimationsMonuments /></Protegee>} />
      <Route path="lieux/nouveau" element={<Protegee><PageEditeurMonument /></Protegee>} />
      <Route path="lieux/:id" element={<Protegee><PageEditeurMonument /></Protegee>} />
      <Route path="score" element={<Protegee role="AGENT"><PageScore /></Protegee>} />
      <Route path="partenaires" element={<Protegee role="AGENT"><PagePartenaires /></Protegee>} />
      <Route path="signalements" element={<Protegee role="AGENT"><PageSignalements /></Protegee>} />
      <Route path="moderation" element={<Protegee role="AGENT"><PageModeration /></Protegee>} />
      <Route path="journal" element={<Protegee role="AGENT"><PageJournal /></Protegee>} />
      <Route path="*" element={<Navigate to="/backoffice" replace />} />
    </Routes>
  )
}
