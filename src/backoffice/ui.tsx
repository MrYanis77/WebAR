import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icone, type NomIcone } from '../commun/Icone'
import type { StatutCompte, StatutContenu, StatutControle, StatutSignalement } from '../commun/types'
import { messageErreur } from '../commun/api'

// Composants d'affichage du back-office : données reçues par les props, aucune logique métier.

export function EnTetePage({ titre, description, actions }: { titre: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="bo-entete">
      <div>
        <h1>{titre}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="bo-entete-actions">{actions}</div>}
    </header>
  )
}

export function Panneau({ titre, sousTitre, action, children, className = '' }: { titre?: string; sousTitre?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panneau ${className}`}>
      {(titre || action) && (
        <div className="panneau-tete">
          <div>
            {titre && <h2>{titre}</h2>}
            {sousTitre && <p>{sousTitre}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Onglets<T extends string>({ valeur, options, onChange }: { valeur: T; options: { id: T; libelle: string; compte?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="onglets" role="tablist">
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" aria-selected={valeur === o.id} className={valeur === o.id ? 'actif' : ''} onClick={() => onChange(o.id)}>
          {o.libelle}
          {o.compte !== undefined && <b>{o.compte}</b>}
        </button>
      ))}
    </div>
  )
}

const LIBELLES: Record<string, [string, string]> = {
  BROUILLON: ['Brouillon', 'pill-stone'],
  PUBLIEE: ['Publiée', 'pill-green'],
  SUSPENDUE: ['Suspendue', 'pill-amber'],
  RETIREE: ['Retirée', 'pill-wine'],
  EN_ATTENTE: ['À vérifier', 'pill-amber'],
  VERIFIE: ['Vérifié', 'pill-green'],
  REFUSE: ['Refusé', 'pill-wine'],
  SUSPENDU: ['Suspendu', 'pill-amber'],
  EN_COURS: ['En cours', 'pill-amber'],
  CONFORME: ['Conforme', 'pill-green'],
  NOUVEAU: ['Nouveau', 'pill-wine'],
  TRAITE: ['Traité', 'pill-stone'],
}

export function BadgeStatut({ statut, libelle }: { statut: StatutContenu | StatutCompte | StatutControle | StatutSignalement | string; libelle?: string }) {
  const [texte, classe] = LIBELLES[statut] ?? [statut, 'pill-stone']
  return <span className={`pill ${classe}`}>{libelle ?? texte}</span>
}

export function Interrupteur({ actif, onChange, libelle, desactive }: { actif: boolean; onChange: () => void; libelle: string; desactive?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={actif} aria-label={libelle} className={`interrupteur ${actif ? 'on' : ''}`} onClick={onChange} disabled={desactive}>
      <i />
    </button>
  )
}

/** Panneau latéral d'édition. */
export function Tiroir({ ouvert, titre, sousTitre, onFermer, children, pied, large }: { ouvert: boolean; titre: string; sousTitre?: string; onFermer: () => void; children: ReactNode; pied?: ReactNode; large?: boolean }) {
  useEffect(() => {
    if (!ouvert) return
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onFermer()
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [ouvert, onFermer])
  if (!ouvert) return null
  return createPortal(
    <div className="bo-voile" onClick={onFermer}>
      <aside className={`tiroir ${large ? 'large' : ''}`} role="dialog" aria-modal="true" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <div className="tiroir-tete">
          <div>
            <h2>{titre}</h2>
            {sousTitre && <p>{sousTitre}</p>}
          </div>
          <button type="button" className="bo-icone" onClick={onFermer} aria-label="Fermer">
            <Icone nom="fermer" taille={18} />
          </button>
        </div>
        <div className="tiroir-corps">{children}</div>
        {pied && <div className="tiroir-pied">{pied}</div>}
      </aside>
    </div>,
    document.body,
  )
}

/** Fenêtre qui exige un motif avant un refus, une suspension ou un retrait (BF-34, BF-44, BF-49). */
export function DialogueMotif({
  ouvert,
  titre,
  description,
  libelleConfirmer,
  danger,
  suggestions = [],
  onConfirmer,
  onFermer,
}: {
  ouvert: boolean
  titre: string
  description?: string
  libelleConfirmer: string
  danger?: boolean
  suggestions?: string[]
  onConfirmer: (motif: string) => void
  onFermer: () => void
}) {
  const [motif, setMotif] = useState('')
  const id = useId()
  useEffect(() => {
    if (ouvert) setMotif('')
  }, [ouvert])
  if (!ouvert) return null
  return createPortal(
    <div className="bo-voile centre" onClick={onFermer}>
      <div className="dialogue" role="alertdialog" aria-modal="true" aria-labelledby={id} onClick={(e) => e.stopPropagation()}>
        <h2 id={id}>{titre}</h2>
        {description && <p className="dialogue-texte">{description}</p>}
        {suggestions.length > 0 && (
          <div className="suggestions">
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => setMotif(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <label className="champ">
          <span className="etiquette">
            Motif <small>Obligatoire · transmis au partenaire</small>
          </span>
          <textarea value={motif} onChange={(e) => setMotif(e.target.value)} rows={3} maxLength={500} autoFocus placeholder="Expliquez la décision de façon claire et vérifiable…" />
        </label>
        <div className="dialogue-actions">
          <button type="button" className="btn btn-fantome" onClick={onFermer}>
            Annuler
          </button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primaire'}`} disabled={motif.trim().length < 5} onClick={() => onConfirmer(motif.trim())}>
            {libelleConfirmer}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Notification éphémère (« Partenaire notifié par mail », etc.). */
/** Message confirmé par la page suivante (ex. « Affiche publiée » affiché sur la liste après l'éditeur). */
let toastEnAttente: string | null = null
export function toastApresNavigation(m: string) {
  toastEnAttente = m
}

export function useToast() {
  const [message, setMessage] = useState<string | null>(null)
  const minuteur = useRef<number | null>(null)
  const afficher = (m: string) => {
    setMessage(m)
    if (minuteur.current) window.clearTimeout(minuteur.current)
    minuteur.current = window.setTimeout(() => setMessage(null), 3800)
  }
  useEffect(() => {
    if (!toastEnAttente) return
    const m = toastEnAttente
    toastEnAttente = null
    afficher(m)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const element = message
    ? createPortal(
        <div className="toast" role="status">
          <Icone nom="check" taille={16} />
          {message}
        </div>,
        document.body,
      )
    : null
  return { afficher, element }
}

export function CarteStat({ libelle, valeur, evolution, icone, note }: { libelle: string; valeur: string; evolution?: string; icone: NomIcone; note?: string }) {
  return (
    <div className="carte-stat">
      <div className="carte-stat-haut">
        <span>{libelle}</span>
        <i>
          <Icone nom={icone} taille={16} />
        </i>
      </div>
      <strong>{valeur}</strong>
      <small>
        {evolution && <b>{evolution}</b>} {note ?? 'ces 30 derniers jours'}
      </small>
    </div>
  )
}

export function Vide({ icone, titre, texte, action }: { icone: NomIcone; titre: string; texte?: string; action?: ReactNode }) {
  return (
    <div className="vide">
      <span>
        <Icone nom={icone} taille={24} />
      </span>
      <strong>{titre}</strong>
      {texte && <p>{texte}</p>}
      {action}
    </div>
  )
}

export function Recherche({ valeur, onChange, placeholder = 'Rechercher' }: { valeur: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="recherche">
      <Icone nom="recherche" taille={15} />
      <input type="search" value={valeur} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </label>
  )
}

// ---------------------------------------------------------------- graphiques SVG

function chemin(points: number[], w: number, h: number, max: number) {
  const pas = w / Math.max(1, points.length - 1)
  return points
    .map((v, i) => {
      const x = i * pas
      const y = h - (v / max) * h
      if (i === 0) return `M${x.toFixed(1)} ${y.toFixed(1)}`
      const px = (i - 1) * pas
      const py = h - (points[i - 1] / max) * h
      const cx = (px + x) / 2
      return `C${cx.toFixed(1)} ${py.toFixed(1)} ${cx.toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
}

export function GraphiqueLignes({ series, etiquettes, hauteur = 190 }: { series: { nom: string; couleur: 'wine' | 'cyan'; valeurs: number[] }[]; etiquettes: string[]; hauteur?: number }) {
  const w = 600
  const h = 180
  // Échelle arrondie adaptée aux petites valeurs (4, 8, 20, 40…) comme aux grandes (centaines).
  const brut = Math.max(4, ...series.flatMap((s) => s.valeurs))
  const pasEchelle = brut <= 20 ? 4 : brut <= 100 ? 20 : 100
  const max = Math.ceil(brut / pasEchelle) * pasEchelle
  const [survol, setSurvol] = useState<number | null>(null)
  const n = series[0]?.valeurs.length ?? 0
  return (
    <div className="graphique" style={{ height: hauteur }}>
      <div className="axe-y" aria-hidden="true">
        {[max, max * 0.75, max / 2, max / 4, 0].map((v) => (
          <span key={v}>{Math.round(v)}</span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={series.map((s) => `${s.nom} : total ${s.valeurs.reduce((a, b) => a + b, 0)}`).join(', ')}
        onMouseLeave={() => setSurvol(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setSurvol(Math.round(((e.clientX - r.left) / r.width) * (n - 1)))
        }}
      >
        {[0.25, 0.5, 0.75].map((k) => (
          <line key={k} x1={0} x2={w} y1={h * k} y2={h * k} className="grille-graphique" />
        ))}
        {/* Aucun tracé tant que la série n'est pas chargée (chemin SVG vide invalide). */}
        {n > 0 && series[0] && <path d={`${chemin(series[0].valeurs, w, h, max)} L${w} ${h} L0 ${h} Z`} className="aire" />}
        {n > 0 && series.map((s) => (
          <path key={s.nom} d={chemin(s.valeurs, w, h, max)} className={`ligne-${s.couleur}`} />
        ))}
        {survol !== null && survol >= 0 && survol < n && <line x1={(survol * w) / (n - 1)} x2={(survol * w) / (n - 1)} y1={0} y2={h} className="curseur-graphique" />}
      </svg>
      {survol !== null && survol >= 0 && survol < n && (
        <div className="info-graphique" style={{ left: `calc(${(survol / Math.max(1, n - 1)) * 100}% * 0.94 + 30px)` }}>
          {series.map((s) => (
            <span key={s.nom}>
              <i className={s.couleur} /> {s.nom} : <b>{s.valeurs[survol]}</b>
            </span>
          ))}
        </div>
      )}
      <div className="axe-x" aria-hidden="true">
        {etiquettes.map((e, i) => (
          <span key={`${e}-${i}`}>{e}</span>
        ))}
      </div>
    </div>
  )
}

export function Legende({ elements }: { elements: { nom: string; couleur: 'wine' | 'cyan' }[] }) {
  return (
    <div className="legende">
      {elements.map((e) => (
        <span key={e.nom}>
          <i className={e.couleur} />
          {e.nom}
        </span>
      ))}
    </div>
  )
}

export function Barres({ donnees, unite = '' }: { donnees: { libelle: string; valeur: number; secondaire?: number }[]; unite?: string }) {
  const max = Math.max(1, ...donnees.map((d) => d.valeur))
  if (donnees.length === 0) return <p className="cellule-vide">Aucune donnée pour le moment.</p>
  return (
    <ul className="barres">
      {/* Clé avec la position : deux lieux peuvent porter le même nom court (constaté : « Château Montbéliard »). */}
      {donnees.map((d, i) => (
        <li key={`${i}-${d.libelle}`}>
          <span>{d.libelle}</span>
          <div>
            <i style={{ width: `${(d.valeur / max) * 100}%` }} />
            {d.secondaire !== undefined && <i className="secondaire" style={{ width: `${(d.secondaire / max) * 100}%` }} />}
          </div>
          <b>
            {d.valeur.toLocaleString('fr-FR')}
            {unite}
          </b>
        </li>
      ))}
    </ul>
  )
}

export function formaterDate(iso: string, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }) {
  return new Intl.DateTimeFormat('fr-FR', options).format(new Date(iso))
}

export function formaterPoids(octets: number) {
  return octets >= 1_000_000 ? `${(octets / 1_000_000).toFixed(1).replace('.', ',')} Mo` : `${Math.round(octets / 1000)} Ko`
}

/** Confirmation d'une suppression ; affiche la raison si elle est refusée. */
export function DialogueSuppression({
  cible,
  description,
  onConfirmer,
  onFermer,
}: {
  cible: string | null
  description: string
  /** Suppression demandée à l'API ; un refus (409, contenu utilisé) est affiché dans le dialogue. */
  onConfirmer: () => Promise<{ ok: true } | { ok: false; raison: string }>
  onFermer: () => void
}) {
  const [refus, setRefus] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  useEffect(() => setRefus(null), [cible])
  if (!cible) return null
  return createPortal(
    <div className="bo-voile centre" onClick={onFermer}>
      <div className="dialogue" role="alertdialog" aria-modal="true" aria-label={`Supprimer ${cible}`} onClick={(e) => e.stopPropagation()}>
        <h2>Supprimer « {cible} » ?</h2>
        <p className="dialogue-texte">{description}</p>
        {refus && (
          <p className="erreur-acces" role="alert">
            <Icone nom="alerte" taille={15} />
            {refus}
          </p>
        )}
        <div className="dialogue-actions">
          <button type="button" className="btn btn-fantome" onClick={onFermer}>
            {refus ? 'Fermer' : 'Annuler'}
          </button>
          {!refus && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={envoi}
              onClick={async () => {
                setEnvoi(true)
                const r = await onConfirmer()
                setEnvoi(false)
                if (r.ok) onFermer()
                else setRefus(r.raison)
              }}
            >
              <Icone nom="poubelle" taille={15} />
              Supprimer
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Date et heure locales « AAAA-MM-JJTHH:mm:ss » (format échangé avec l'API, heure de Paris). */
export function maintenantLocal(decalageMs = 0) {
  const d = new Date(Date.now() + decalageMs)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
}

/**
 * Exécute une action de l'API : message de succès facultatif, ou message d'erreur renvoyé par le
 * serveur (droits, validation, conflit). Renvoie true si l'action a réussi.
 */
export async function executer(toast: { afficher: (m: string) => void }, action: () => Promise<unknown>, succes?: string) {
  try {
    await action()
    if (succes) toast.afficher(succes)
    return true
  } catch (e) {
    toast.afficher(messageErreur(e))
    return false
  }
}

/** Une partie du spectacle (ou de l'affiche) dans le récapitulatif : son résumé et le bouton de sa page. */
export function SectionRecap({
  icone,
  titre,
  lignes,
  alerte,
  bouton,
  onOuvrir,
  action,
}: {
  icone: NomIcone
  titre: string
  lignes: [string, string][]
  alerte?: string
  /** Bouton qui ouvre la page de la section ; absent en lecture seule (affiche d'un partenaire vue par un agent). */
  bouton?: string
  onOuvrir?: () => void
  /** Action supplémentaire (ex. « Activer l'animation »), sous le bouton principal. */
  action?: ReactNode
}) {
  return (
    <section className={`section-recap ${alerte ? 'a-corriger' : ''}`}>
      <span className="icone-section">
        <Icone nom={icone} taille={20} />
      </span>
      <div>
        <h3>{titre}</h3>
        <dl>
          {lignes.map(([dt, dd]) => (
            <div key={dt}>
              <dt>{dt} :</dt>
              <dd>{dd}</dd>
            </div>
          ))}
        </dl>
        {alerte && (
          <p className="alerte-section">
            <Icone nom="alerte" taille={13} /> {alerte}
          </p>
        )}
      </div>
      {(bouton || action) && (
        <div className="actions-section-recap">
          {bouton && onOuvrir && (
            <button type="button" className="btn btn-secondaire petit" onClick={onOuvrir}>
              <Icone nom={icone === 'cube' ? 'cube' : 'crayon'} taille={13} /> {bouton}
            </button>
          )}
          {action}
        </div>
      )}
    </section>
  )
}
