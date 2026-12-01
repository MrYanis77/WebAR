// Champs communs aux formulaires de compte (connexion, inscription, mot de passe oublié, « Mon compte »,
// comptes gérés par les agents) : mot de passe avec un œil pour l'afficher, règles du mot de passe
// sécurisé cochées en direct, téléphone avec l'indicatif +33 (audit du 01/12).
import { useState, type ReactNode } from 'react'
import { Icone } from '../../commun/Icone'
import { normaliserTelephone, REGLES_MOT_DE_PASSE } from '../../commun/schemas'

/** Champ mot de passe avec un bouton « œil » qui l'affiche ou le masque. */
export function ChampMotDePasse({
  valeur,
  onChange,
  autoComplete,
  erreur,
  libelle,
  aide,
  id,
}: {
  valeur: string
  onChange: (v: string) => void
  autoComplete: 'current-password' | 'new-password'
  erreur?: boolean
  libelle: ReactNode
  aide?: ReactNode
  id?: string
}) {
  const [visible, setVisible] = useState(false)
  return (
    <label className={`champ ${erreur ? 'erreur' : ''}`}>
      <span className="etiquette">{libelle}</span>
      <span className="champ-mot-de-passe">
        <input id={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} value={valeur} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
        <button
          type="button"
          className="oeil-mot-de-passe"
          onClick={() => setVisible(!visible)}
          aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          aria-pressed={visible}
          title={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
        >
          <Icone nom={visible ? 'oeilBarre' : 'oeil'} taille={18} />
        </button>
      </span>
      {aide && <span className="aide">{aide}</span>}
    </label>
  )
}

/** Force du mot de passe : barre colorée et règles cochées une à une. */
export function ReglesMotDePasse({ motDePasse }: { motDePasse: string }) {
  const respectees = REGLES_MOT_DE_PASSE.filter((r) => r.test(motDePasse)).length
  const niveau = respectees === REGLES_MOT_DE_PASSE.length ? (motDePasse.length >= 16 ? 'fort' : 'bon') : respectees >= 3 ? 'moyen' : 'faible'
  const libelle = { faible: 'Trop faible', moyen: 'Moyen', bon: 'Sécurisé', fort: 'Très sécurisé' }[niveau]
  return (
    <div className="regles-mot-de-passe" aria-live="polite">
      <div className={`force-mot-de-passe ${niveau}`}>
        <span style={{ width: `${(respectees / REGLES_MOT_DE_PASSE.length) * 100}%` }} />
      </div>
      <small className="libelle-force">{motDePasse ? `Mot de passe : ${libelle.toLowerCase()}` : 'Choisissez un mot de passe sécurisé'}</small>
      <ul>
        {REGLES_MOT_DE_PASSE.map((r) => {
          const ok = r.test(motDePasse)
          return (
            <li key={r.libelle} className={ok ? 'ok' : ''}>
              <Icone nom={ok ? 'check' : 'fermer'} taille={12} /> {r.libelle}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Valeur affichée dans le champ : le numéro sans l'indicatif (+33 est écrit devant le champ). */
export const telephoneSansIndicatif = (t?: string) => (t ?? '').replace(/^\+33\s?/, '')

/** Téléphone français : indicatif +33 fixe, 9 chiffres (le 0 initial est accepté), validité vérifiée. */
export function ChampTelephone({ valeur, onChange, facultatif = true, tente }: { valeur: string; onChange: (v: string) => void; facultatif?: boolean; tente?: boolean }) {
  const invalide = !!valeur.trim() && !normaliserTelephone(valeur)
  return (
    <label className={`champ ${invalide && (tente || valeur.replace(/\D/g, '').length >= 9) ? 'erreur' : ''}`}>
      <span className="etiquette">Téléphone {facultatif && <small>Facultatif</small>}</span>
      <span className="champ-telephone">
        <span className="indicatif" aria-hidden="true">
          🇫🇷 +33
        </span>
        <input
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          value={valeur}
          onChange={(e) => onChange(e.target.value.replace(/[^\d\s.+-]/g, '').slice(0, 17))}
          placeholder="6 12 34 56 78"
          aria-label="Téléphone, après l’indicatif +33"
        />
      </span>
      {invalide ? <span className="message-erreur">Numéro invalide : 9 chiffres après +33 (ex. 6 12 34 56 78).</span> : <span className="aide">Numéro français, fixe ou mobile.</span>}
    </label>
  )
}

/** Numéro saisi (sans indicatif) → numéro complet « +33 … » envoyé à l'API, ou undefined s'il est vide. */
export const telephoneComplet = (saisie: string) => (saisie.trim() ? (normaliserTelephone(saisie) ?? saisie.trim()) : undefined)
