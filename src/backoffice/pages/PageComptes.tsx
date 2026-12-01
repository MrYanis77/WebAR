import { useState, type FormEvent } from 'react'
import { SECTEURS } from '../../commun/constantes'
import { Icone } from '../../commun/Icone'
import { messageErreur } from '../../commun/api'
import { motDePasseSecurise, normaliserTelephone } from '../../commun/schemas'
import { enregistrerUtilisateur, envoyerLienMotDePasse, useEtat, useUtilisateurs, type DonneesCompteAdmin } from '../../commun/store'
import type { StatutCompte, Utilisateur } from '../../commun/types'
import { ChampMotDePasse, ChampTelephone, ReglesMotDePasse, telephoneComplet, telephoneSansIndicatif } from '../composants/ChampsCompte'
import { BadgeStatut, EnTetePage, executer, formaterDate, Onglets, Panneau, Recherche, Tiroir, useToast } from '../ui'

type Filtre = 'tous' | 'AGENT' | 'PARTENAIRE' | 'EN_ATTENTE'

const STATUTS: { id: StatutCompte; libelle: string }[] = [
  { id: 'VERIFIE', libelle: 'Vérifié (actif)' },
  { id: 'EN_ATTENTE', libelle: 'En attente de vérification' },
  { id: 'SUSPENDU', libelle: 'Suspendu' },
  { id: 'REFUSE', libelle: 'Refusé' },
]

interface Formulaire {
  role: 'AGENT' | 'PARTENAIRE'
  nom: string
  email: string
  statut: StatutCompte
  motif: string
  nomStructure: string
  secteur: string
  adresse: string
  contactTelephone: string
  /** Mot de passe défini par l'agent ; vide : un lien est envoyé par mail. */
  motDePasse: string
}

const vide = (role: 'AGENT' | 'PARTENAIRE'): Formulaire => ({ role, nom: '', email: '', statut: 'VERIFIE', motif: '', nomStructure: '', secteur: '', adresse: '', contactTelephone: '', motDePasse: '' })
const depuis = (u: Utilisateur): Formulaire => ({
  role: u.role,
  nom: u.nom,
  email: u.email,
  statut: u.statut,
  motif: u.motifStatut ?? '',
  nomStructure: u.nomStructure ?? '',
  secteur: u.secteur ?? '',
  adresse: u.adresse ?? '',
  contactTelephone: telephoneSansIndicatif(u.contactTelephone),
  motDePasse: '',
})

/**
 * Contrôle des comptes (audit du 01/12) : un agent consulte tous les comptes, agents et partenaires, en
 * crée (agent ou partenaire) et modifie toutes leurs données : identité, adresse e-mail, structure,
 * téléphone, statut (avec motif), mot de passe (saisi, ou lien envoyé par mail).
 */
export default function PageComptes() {
  const etat = useEtat()
  const toast = useToast()
  const requete = useUtilisateurs()
  const comptes = requete.data ?? []
  const [filtre, setFiltre] = useState<Filtre>('tous')
  const [texte, setTexte] = useState('')
  const [edition, setEdition] = useState<{ id?: string; f: Formulaire } | null>(null)
  const [tente, setTente] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  const moi = etat.session?.email

  const liste = comptes
    .filter((c) => filtre === 'tous' || (filtre === 'EN_ATTENTE' ? c.statut === 'EN_ATTENTE' : c.role === filtre))
    .filter((c) => `${c.nom} ${c.email} ${c.nomStructure ?? ''} ${c.secteur ?? ''}`.toLowerCase().includes(texte.toLowerCase()))

  const f = edition?.f
  const maj = (p: Partial<Formulaire>) => setEdition((e) => (e ? { ...e, f: { ...e.f, ...p } } : e))
  const original = edition?.id ? comptes.find((c) => c.id === edition.id) : undefined
  const soiMeme = !!original && original.email === moi
  const statutChange = !!f && (!original || original.statut !== f.statut)
  const erreurs = f && {
    nom: !f.nom.trim(),
    email: !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(f.email.trim()),
    nomStructure: f.role === 'PARTENAIRE' && !f.nomStructure.trim(),
    secteur: f.role === 'PARTENAIRE' && !f.secteur,
    adresse: f.role === 'PARTENAIRE' && !f.adresse.trim(),
    contactTelephone: !!f.contactTelephone.trim() && !normaliserTelephone(f.contactTelephone),
    motDePasse: !!f.motDePasse && !motDePasseSecurise(f.motDePasse),
    motif: f.statut !== 'VERIFIE' && statutChange && f.motif.trim().length < 5,
  }

  function ouvrir(id: string | undefined, formulaire: Formulaire) {
    setEdition({ id, f: formulaire })
    setTente(false)
    setErreur(null)
  }

  async function enregistrer(e: FormEvent) {
    e.preventDefault()
    if (!f || !erreurs) return
    setTente(true)
    setErreur(null)
    if (Object.values(erreurs).some(Boolean)) return setErreur('Complétez ou corrigez les champs signalés.')
    const d: DonneesCompteAdmin = {
      role: f.role,
      nom: f.nom.trim(),
      email: f.email.trim().toLowerCase(),
      statut: f.statut,
      motif: f.motif.trim() || undefined,
      contactTelephone: telephoneComplet(f.contactTelephone),
      motDePasse: f.motDePasse || undefined,
      ...(f.role === 'PARTENAIRE' ? { nomStructure: f.nomStructure.trim(), secteur: f.secteur, adresse: f.adresse.trim() } : {}),
    }
    setEnvoi(true)
    try {
      await enregistrerUtilisateur(d, edition?.id)
      toast.afficher(edition?.id ? `Compte de ${d.nomStructure ?? d.nom} enregistré` : f.motDePasse ? `Compte créé pour ${d.email}` : `Compte créé : un lien pour choisir le mot de passe est envoyé à ${d.email}`)
      setEdition(null)
    } catch (err) {
      setErreur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  const n = (x: Filtre) => (x === 'tous' ? comptes.length : x === 'EN_ATTENTE' ? comptes.filter((c) => c.statut === 'EN_ATTENTE').length : comptes.filter((c) => c.role === x).length)

  return (
    <>
      <EnTetePage
        titre="Comptes"
        description="Tous les comptes du back-office : agents de la mairie et partenaires. Consultez, créez et modifiez leurs données."
        actions={
          <>
            <button type="button" className="btn btn-secondaire" onClick={() => ouvrir(undefined, vide('AGENT'))}>
              <Icone nom="plus" taille={15} /> Compte agent
            </button>
            <button type="button" className="btn btn-primaire" onClick={() => ouvrir(undefined, vide('PARTENAIRE'))}>
              <Icone nom="plus" taille={15} /> Compte partenaire
            </button>
          </>
        }
      />
      <div className="bo-defilement">
        <div className="barre-outils">
          <Onglets
            valeur={filtre}
            onChange={setFiltre}
            options={[
              { id: 'tous', libelle: 'Tous', compte: n('tous') },
              { id: 'AGENT', libelle: 'Agents', compte: n('AGENT') },
              { id: 'PARTENAIRE', libelle: 'Partenaires', compte: n('PARTENAIRE') },
              { id: 'EN_ATTENTE', libelle: 'À vérifier', compte: n('EN_ATTENTE') },
            ]}
          />
          <Recherche valeur={texte} onChange={setTexte} placeholder="Nom, e-mail, structure…" />
        </div>
        <Panneau>
          <div className="table-defilante">
            <table className="table">
              <thead>
                <tr>
                  <th>Compte</th>
                  <th>Rôle</th>
                  <th>Contact</th>
                  <th>Créé le</th>
                  <th>Dernière connexion</th>
                  <th>Statut</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {requete.isLoading && (
                  <tr>
                    <td colSpan={7} className="cellule-vide">
                      Chargement…
                    </td>
                  </tr>
                )}
                {liste.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <button type="button" className="lien-cellule" onClick={() => ouvrir(c.id, depuis(c))}>
                        <span className="avatar">{(c.nomStructure ?? c.nom).slice(0, 2).toUpperCase()}</span>
                        <span>
                          <strong>{c.nomStructure ?? c.nom}</strong>
                          <small>{c.role === 'PARTENAIRE' ? c.secteur : c.email === moi ? 'Vous' : 'Ville de Montbéliard'}</small>
                        </span>
                      </button>
                    </td>
                    <td>{c.role === 'AGENT' ? <span className="pill pill-wine">Agent</span> : <span className="pill pill-cyan">Partenaire</span>}</td>
                    <td>
                      {c.nom}
                      <small>{c.email}</small>
                      {c.contactTelephone && <small>{c.contactTelephone}</small>}
                    </td>
                    <td>{formaterDate(c.creeLe)}</td>
                    <td>{c.derniereConnexion ? formaterDate(c.derniereConnexion, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                    <td>
                      <BadgeStatut statut={c.statut} />
                    </td>
                    <td>
                      <div className="ligne-compte-actions">
                        <button type="button" className="btn btn-fantome petit" onClick={() => ouvrir(c.id, depuis(c))}>
                          <Icone nom="crayon" taille={13} /> Modifier
                        </button>
                        <button
                          type="button"
                          className="btn btn-texte petit"
                          title="Envoyer un lien pour choisir un nouveau mot de passe"
                          onClick={() => void executer(toast, () => envoyerLienMotDePasse(c.id), `Lien de mot de passe envoyé à ${c.email}`)}
                        >
                          <Icone nom="courrier" taille={13} /> Lien mot de passe
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!requete.isLoading && liste.length === 0 && (
                  <tr>
                    <td colSpan={7} className="cellule-vide">
                      Aucun compte dans cette catégorie.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panneau>
      </div>

      <Tiroir
        ouvert={!!edition}
        large
        titre={edition?.id ? `Modifier le compte${original ? ` · ${original.nomStructure ?? original.nom}` : ''}` : f?.role === 'AGENT' ? 'Nouveau compte agent' : 'Nouveau compte partenaire'}
        sousTitre={original ? `${original.role === 'AGENT' ? 'Agent' : 'Partenaire'} · créé le ${formaterDate(original.creeLe)}${original.charteAccepteeLe ? ` · charte acceptée le ${formaterDate(original.charteAccepteeLe)}` : ''}` : 'Le compte reçoit un mail à sa création.'}
        onFermer={() => setEdition(null)}
        pied={
          <div className="actions-ligne">
            <button type="button" className="btn btn-fantome" onClick={() => setEdition(null)}>
              Annuler
            </button>
            <button type="submit" form="formulaire-compte" className="btn btn-primaire" disabled={envoi}>
              {envoi ? <span className="spinner" /> : <Icone nom="check" taille={15} />} {edition?.id ? 'Enregistrer' : 'Créer le compte'}
            </button>
          </div>
        }
      >
        {f && erreurs && (
          <form id="formulaire-compte" className="formulaire-compte" onSubmit={enregistrer} noValidate>
            <fieldset>
              <legend>{f.role === 'AGENT' ? 'Agent de la mairie' : 'Personne de contact'}</legend>
              <div className="grille-champs">
                <label className={`champ ${tente && erreurs.nom ? 'erreur' : ''}`}>
                  <span className="etiquette">Nom et prénom</span>
                  <input value={f.nom} onChange={(e) => maj({ nom: e.target.value })} maxLength={100} />
                </label>
                <label className={`champ ${tente && erreurs.email ? 'erreur' : ''}`}>
                  <span className="etiquette">Adresse e-mail (identifiant)</span>
                  <input type="email" value={f.email} onChange={(e) => maj({ email: e.target.value })} maxLength={255} />
                </label>
                <ChampTelephone valeur={f.contactTelephone} onChange={(contactTelephone) => maj({ contactTelephone })} tente={tente} />
              </div>
            </fieldset>

            {f.role === 'PARTENAIRE' && (
              <fieldset>
                <legend>Structure</legend>
                <div className="grille-champs">
                  <label className={`champ ${tente && erreurs.nomStructure ? 'erreur' : ''}`}>
                    <span className="etiquette">Nom de la structure</span>
                    <input value={f.nomStructure} onChange={(e) => maj({ nomStructure: e.target.value })} maxLength={150} />
                  </label>
                  <label className={`champ ${tente && erreurs.secteur ? 'erreur' : ''}`}>
                    <span className="etiquette">Secteur d’activité</span>
                    <select value={f.secteur} onChange={(e) => maj({ secteur: e.target.value })}>
                      <option value="">Choisir…</option>
                      {SECTEURS.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                      {f.secteur && !SECTEURS.includes(f.secteur as never) && <option>{f.secteur}</option>}
                    </select>
                  </label>
                  <label className={`champ pleine ${tente && erreurs.adresse ? 'erreur' : ''}`}>
                    <span className="etiquette">Adresse</span>
                    <input value={f.adresse} onChange={(e) => maj({ adresse: e.target.value })} maxLength={255} />
                  </label>
                </div>
              </fieldset>
            )}

            <fieldset>
              <legend>Accès</legend>
              <label className="champ">
                <span className="etiquette">Statut du compte</span>
                <select value={f.statut} onChange={(e) => maj({ statut: e.target.value as StatutCompte })} disabled={soiMeme}>
                  {STATUTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.libelle}
                    </option>
                  ))}
                </select>
                {soiMeme && <span className="aide">Vous ne pouvez pas changer le statut de votre propre compte.</span>}
              </label>
              {f.statut !== 'VERIFIE' && (
                <label className={`champ ${tente && erreurs.motif ? 'erreur' : ''}`}>
                  <span className="etiquette">
                    Motif <small>Envoyé par mail à la personne</small>
                  </span>
                  <textarea rows={2} value={f.motif} onChange={(e) => maj({ motif: e.target.value })} maxLength={500} />
                </label>
              )}
              <ChampMotDePasse
                libelle={
                  <>
                    {edition?.id ? 'Nouveau mot de passe' : 'Mot de passe'} <small>Facultatif</small>
                  </>
                }
                valeur={f.motDePasse}
                onChange={(motDePasse) => maj({ motDePasse })}
                autoComplete="new-password"
                erreur={tente && erreurs.motDePasse}
                aide={edition?.id ? 'Laissez vide pour garder le mot de passe actuel, ou utilisez « Lien mot de passe ».' : 'Laissez vide : la personne recevra un lien par mail pour choisir son mot de passe.'}
              />
              {f.motDePasse && <ReglesMotDePasse motDePasse={f.motDePasse} />}
            </fieldset>

            {erreur && (
              <p className="erreur-acces" role="alert">
                <Icone nom="alerte" taille={15} />
                {erreur}
              </p>
            )}
          </form>
        )}
      </Tiroir>
      {toast.element}
    </>
  )
}
