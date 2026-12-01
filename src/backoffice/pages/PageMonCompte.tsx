import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { SECTEURS } from '../../commun/constantes'
import { Icone } from '../../commun/Icone'
import { messageErreur } from '../../commun/api'
import { motDePasseSecurise, normaliserTelephone } from '../../commun/schemas'
import { changerMotDePasse, majMonCompte, supprimerMonCompte, useMonCompte } from '../../commun/store'
import { ChampMotDePasse, ChampTelephone, ReglesMotDePasse, telephoneComplet, telephoneSansIndicatif } from '../composants/ChampsCompte'
import { BadgeStatut, EnTetePage, formaterDate, Panneau, useToast } from '../ui'

/**
 * « Mon compte » (audit du 01/12) : chacun modifie ses données (nom, adresse e-mail, et pour un partenaire
 * sa structure, son secteur, son adresse et son téléphone) et son mot de passe. Un mail confirme chaque
 * changement ; changer d'adresse e-mail demande le mot de passe actuel.
 */
export default function PageMonCompte() {
  const toast = useToast()
  const { data: compte, isLoading } = useMonCompte()
  const [f, setF] = useState({ nom: '', email: '', nomStructure: '', secteur: '', adresse: '', contactTelephone: '', motDePasseActuel: '' })
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  const [mdp, setMdp] = useState({ actuel: '', nouveau: '', confirmation: '' })
  const [erreurMdp, setErreurMdp] = useState<string | null>(null)
  const [envoiMdp, setEnvoiMdp] = useState(false)
  /** Suppression du compte dans l'application : mot de passe et case de confirmation, mail ensuite (demande du 01/12). */
  const [suppression, setSuppression] = useState({ ouverte: false, motDePasse: '', compris: false, erreur: null as string | null, envoi: false })
  const navigate = useNavigate()

  useEffect(() => {
    if (compte)
      setF({
        nom: compte.nom,
        email: compte.email,
        nomStructure: compte.nomStructure ?? '',
        secteur: compte.secteur ?? '',
        adresse: compte.adresse ?? '',
        contactTelephone: telephoneSansIndicatif(compte.contactTelephone),
        motDePasseActuel: '',
      })
  }, [compte])

  if (isLoading || !compte) return <div className="bo-defilement">Chargement…</div>
  const partenaire = compte.role === 'PARTENAIRE'
  const emailChange = f.email.trim().toLowerCase() !== compte.email

  async function enregistrer(e: FormEvent) {
    e.preventDefault()
    setErreur(null)
    if (!f.nom.trim()) return setErreur('Indiquez votre nom.')
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(f.email.trim())) return setErreur('Adresse e-mail invalide.')
    if (partenaire && (!f.nomStructure.trim() || !f.secteur || !f.adresse.trim())) return setErreur('Structure, secteur et adresse sont obligatoires.')
    if (f.contactTelephone.trim() && !normaliserTelephone(f.contactTelephone)) return setErreur('Numéro de téléphone invalide : 9 chiffres après +33.')
    if (emailChange && !f.motDePasseActuel) return setErreur('Saisissez votre mot de passe actuel pour changer d’adresse e-mail.')
    setEnvoi(true)
    try {
      await majMonCompte({
        nom: f.nom.trim(),
        email: f.email.trim().toLowerCase(),
        contactTelephone: telephoneComplet(f.contactTelephone),
        motDePasseActuel: emailChange ? f.motDePasseActuel : undefined,
        ...(partenaire ? { nomStructure: f.nomStructure.trim(), secteur: f.secteur, adresse: f.adresse.trim() } : {}),
      })
      toast.afficher('Compte enregistré — un mail de confirmation vous est envoyé')
    } catch (err) {
      setErreur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  async function modifierMotDePasse(e: FormEvent) {
    e.preventDefault()
    setErreurMdp(null)
    if (!mdp.actuel) return setErreurMdp('Saisissez votre mot de passe actuel.')
    if (!motDePasseSecurise(mdp.nouveau)) return setErreurMdp('Le nouveau mot de passe doit respecter toutes les règles.')
    if (mdp.nouveau !== mdp.confirmation) return setErreurMdp('Les deux nouveaux mots de passe ne sont pas identiques.')
    setEnvoiMdp(true)
    try {
      await changerMotDePasse(mdp.actuel, mdp.nouveau)
      setMdp({ actuel: '', nouveau: '', confirmation: '' })
      toast.afficher('Mot de passe modifié — un mail de confirmation vous est envoyé')
    } catch (err) {
      setErreurMdp(messageErreur(err))
    } finally {
      setEnvoiMdp(false)
    }
  }

  const alerte = (texte: string | null) =>
    texte && (
      <p className="erreur-acces" role="alert">
        <Icone nom="alerte" taille={15} />
        {texte}
      </p>
    )

  return (
    <>
      <EnTetePage titre="Mon compte" description={`${partenaire ? 'Compte partenaire' : 'Agent de la mairie'} · créé le ${formaterDate(compte.creeLe)}`} actions={<BadgeStatut statut={compte.statut} />} />
      <div className="bo-defilement">
        <div className="mon-compte">
          <Panneau titre="Mes informations" sousTitre="Un mail vous confirme chaque modification.">
            <form className="formulaire-compte" onSubmit={enregistrer} noValidate>
              <div className="grille-champs">
                <label className="champ">
                  <span className="etiquette">{partenaire ? 'Personne de contact' : 'Nom et prénom'}</span>
                  <input value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} maxLength={100} autoComplete="name" />
                </label>
                <label className="champ">
                  <span className="etiquette">Adresse e-mail (identifiant)</span>
                  <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} maxLength={255} autoComplete="email" />
                </label>
                {emailChange && (
                  <div className="pleine">
                    <ChampMotDePasse
                      libelle="Mot de passe actuel"
                      valeur={f.motDePasseActuel}
                      onChange={(motDePasseActuel) => setF({ ...f, motDePasseActuel })}
                      autoComplete="current-password"
                      aide="Demandé pour changer d’adresse e-mail. Un mail prévient aussi votre ancienne adresse."
                    />
                  </div>
                )}
                {partenaire && (
                  <>
                    <label className="champ">
                      <span className="etiquette">Nom de la structure</span>
                      <input value={f.nomStructure} onChange={(e) => setF({ ...f, nomStructure: e.target.value })} maxLength={150} />
                    </label>
                    <label className="champ">
                      <span className="etiquette">Secteur d’activité</span>
                      <select value={f.secteur} onChange={(e) => setF({ ...f, secteur: e.target.value })}>
                        <option value="">Choisir…</option>
                        {SECTEURS.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                        {f.secteur && !SECTEURS.includes(f.secteur as never) && <option>{f.secteur}</option>}
                      </select>
                    </label>
                    <label className="champ pleine">
                      <span className="etiquette">Adresse</span>
                      <input value={f.adresse} onChange={(e) => setF({ ...f, adresse: e.target.value })} maxLength={255} autoComplete="street-address" />
                    </label>
                  </>
                )}
                <ChampTelephone valeur={f.contactTelephone} onChange={(contactTelephone) => setF({ ...f, contactTelephone })} />
              </div>
              {alerte(erreur)}
              <div className="actions">
                <button type="submit" className="btn btn-primaire" disabled={envoi}>
                  {envoi ? <span className="spinner" /> : <Icone nom="check" taille={15} />} Enregistrer
                </button>
              </div>
            </form>
          </Panneau>

          <Panneau titre="Mot de passe" sousTitre="Choisissez un mot de passe sécurisé, différent de vos autres comptes.">
            <form className="formulaire-compte" onSubmit={modifierMotDePasse} noValidate>
              <ChampMotDePasse libelle="Mot de passe actuel" valeur={mdp.actuel} onChange={(actuel) => setMdp({ ...mdp, actuel })} autoComplete="current-password" />
              <ChampMotDePasse libelle="Nouveau mot de passe" valeur={mdp.nouveau} onChange={(nouveau) => setMdp({ ...mdp, nouveau })} autoComplete="new-password" />
              <ReglesMotDePasse motDePasse={mdp.nouveau} />
              <ChampMotDePasse
                libelle="Confirmez le nouveau mot de passe"
                valeur={mdp.confirmation}
                onChange={(confirmation) => setMdp({ ...mdp, confirmation })}
                autoComplete="new-password"
                erreur={!!mdp.confirmation && mdp.confirmation !== mdp.nouveau}
                aide={mdp.confirmation && mdp.confirmation !== mdp.nouveau ? <span className="message-erreur">Les deux mots de passe ne sont pas identiques.</span> : undefined}
              />
              {alerte(erreurMdp)}
              <div className="actions">
                <button type="submit" className="btn btn-primaire" disabled={envoiMdp}>
                  {envoiMdp ? <span className="spinner" /> : <Icone nom="cadenas" taille={15} />} Changer le mot de passe
                </button>
              </div>
            </form>
          </Panneau>

          <Panneau titre="Supprimer mon compte" sousTitre="Définitif : votre compte est supprimé aussitôt, puis un mail vous le confirme.">
            <div className="formulaire-compte zone-suppression">
              <p className="aide-bloc">
                {partenaire
                  ? 'Vos affiches, animations, spectacles et fichiers seront supprimés avec votre compte : leurs QR codes ne fonctionneront plus.'
                  : 'Les affiches, animations et fichiers de la Ville que vous avez créés restent en ligne : ils sont confiés à un autre agent.'}
              </p>
              {!suppression.ouverte ? (
                <div className="actions">
                  <button type="button" className="btn btn-texte-danger" onClick={() => setSuppression({ ...suppression, ouverte: true })}>
                    <Icone nom="poubelle" taille={15} /> Supprimer mon compte…
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!suppression.motDePasse) return setSuppression({ ...suppression, erreur: 'Saisissez votre mot de passe pour confirmer que c’est bien vous.' })
                    if (!suppression.compris) return setSuppression({ ...suppression, erreur: 'Cochez la case pour confirmer que la suppression est définitive.' })
                    setSuppression({ ...suppression, envoi: true, erreur: null })
                    try {
                      await supprimerMonCompte(suppression.motDePasse)
                      navigate('/backoffice/connexion', { replace: true, state: { info: `Votre compte est supprimé. Un mail de confirmation a été envoyé à ${compte.email}.` } })
                    } catch (err) {
                      setSuppression((x) => ({ ...x, envoi: false, erreur: messageErreur(err) }))
                    }
                  }}
                  noValidate
                >
                  <ChampMotDePasse libelle="Votre mot de passe" valeur={suppression.motDePasse} onChange={(motDePasse) => setSuppression({ ...suppression, motDePasse })} autoComplete="current-password" />
                  <label className="case">
                    <input type="checkbox" checked={suppression.compris} onChange={(e) => setSuppression({ ...suppression, compris: e.target.checked })} />
                    Je comprends que mon compte sera supprimé définitivement, sans retour possible.
                  </label>
                  {alerte(suppression.erreur)}
                  <div className="actions">
                    <button type="button" className="btn btn-fantome" onClick={() => setSuppression({ ...suppression, ouverte: false, motDePasse: '', compris: false, erreur: null })}>
                      Annuler
                    </button>
                    <button type="submit" className="btn btn-danger" disabled={suppression.envoi}>
                      {suppression.envoi ? <span className="spinner" /> : <Icone nom="poubelle" taille={15} />} Supprimer définitivement mon compte
                    </button>
                  </div>
                </form>
              )}
            </div>
          </Panneau>
        </div>
      </div>
      {toast.element}
    </>
  )
}
