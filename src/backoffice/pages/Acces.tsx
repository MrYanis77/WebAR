import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { SECTEURS } from '../../commun/constantes'
import { Icone } from '../../commun/Icone'
import { Logo } from '../../commun/Logo'
import { Altcha } from '../../commun/Altcha'
import { messageErreur } from '../../commun/api'
import { motDePasseSecurise, normaliserTelephone } from '../../commun/schemas'
import { confirmerSuppressionCompte, connexion, demanderReinitialisation, inscrirePartenaire, reinitialiserMotDePasse, renvoyerCode, validerCode, verifierDisponibilite } from '../../commun/store'
import { ChampMotDePasse, ChampTelephone, ReglesMotDePasse, telephoneComplet } from '../composants/ChampsCompte'

const emailValide = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e.trim())

/** Cadre des pages d'accès : la marque (photo de la place) à gauche, le formulaire à droite. */
function CadreAcces({ children }: { children: ReactNode }) {
  return (
    <div className="acces">
      <aside className="acces-marque">
        {/* Sur la photo de la place, la variante « couleur » (bordeaux, coins cyan) reste lisible. */}
        <Link to="/backoffice" className="bo-logo logo-acces" aria-label="Mira">
          <Logo forme="rectangle" variante="couleur" hauteur={64} decoratif />
        </Link>
        <div>
          <span className="pill pill-cyan">Back-office</span>
          <h1>
            Faites vivre la ville, <em>affiche après affiche.</em>
          </h1>
          <p>Animations en réalité augmentée, affiches à QR code, zones d’affichage et modération : un même espace pour la mairie et ses partenaires.</p>
        </div>
        <span />
      </aside>
      <main className="acces-formulaire">{children}</main>
    </div>
  )
}

function MessageErreur({ texte }: { texte: string | null }) {
  if (!texte) return null
  return (
    <p className="erreur-acces" role="alert">
      <Icone nom="alerte" taille={15} />
      {texte}
    </p>
  )
}

/**
 * Connexion par l'API : mot de passe vérifié par Argon2id, blocage 15 min après 5 échecs (BNF-10),
 * puis, pour les agents (si la double authentification est active), code à 6 chiffres envoyé par mail.
 */
export function PageConnexion() {
  const navigate = useNavigate()
  const location = useLocation()
  const depuis = (location.state as { depuis?: string } | null)?.depuis ?? '/backoffice'
  const emailInitial = (location.state as { email?: string } | null)?.email ?? ''
  const [email, setEmail] = useState(emailInitial)
  const [mdp, setMdp] = useState('')
  const [etape, setEtape] = useState<'identifiants' | 'code'>('identifiants')
  const [info, setInfo] = useState<string | null>((location.state as { info?: string } | null)?.info ?? null)
  const [code, setCode] = useState('')
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)

  async function soumettre(e: FormEvent) {
    e.preventDefault()
    setErreur(null)
    setInfo(null)
    if (!email.trim() || !mdp) return setErreur('Saisissez votre adresse e-mail et votre mot de passe.')
    setEnvoi(true)
    try {
      const suite = await connexion(email.trim().toLowerCase(), mdp)
      if (suite === 'CODE') setEtape('code')
      else navigate(depuis, { replace: true })
    } catch (err) {
      setErreur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  async function valider(e: FormEvent) {
    e.preventDefault()
    setErreur(null)
    if (!/^\d{6}$/.test(code)) return setErreur('Saisissez les 6 chiffres reçus par mail.')
    setEnvoi(true)
    try {
      await validerCode(code)
      navigate(depuis, { replace: true })
    } catch (err) {
      setErreur(messageErreur(err))
      setCode('')
      // Après 5 essais ou à l'expiration, le serveur annule le code : retour au mot de passe.
      if (/reprenez la connexion/.test(messageErreur(err))) setEtape('identifiants')
    } finally {
      setEnvoi(false)
    }
  }

  async function renvoyer() {
    setErreur(null)
    setInfo(null)
    try {
      await renvoyerCode()
      setInfo('Un nouveau code vient de vous être envoyé.')
    } catch (err) {
      setErreur(messageErreur(err))
    }
  }

  return (
    <CadreAcces>
      {etape === 'identifiants' ? (
        <form onSubmit={soumettre} className="carte-acces" noValidate>
          <h2>Connexion</h2>
          <p className="aide-acces">Agents de la mairie et partenaires vérifiés.</p>
          {info && (
            <p className="info-acces" role="status">
              <Icone nom="check" taille={15} /> {info}
            </p>
          )}
          <label className="champ">
            <span className="etiquette">Adresse e-mail</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <ChampMotDePasse libelle="Mot de passe" valeur={mdp} onChange={setMdp} autoComplete="current-password" />
          <p className="lien-oubli">
            <Link to="/backoffice/mot-de-passe-oublie" state={{ email }}>
              Mot de passe oublié ?
            </Link>
          </p>
          <MessageErreur texte={erreur} />
          <button type="submit" className="btn btn-primaire btn-bloc" disabled={envoi}>
            {envoi ? 'Connexion…' : 'Se connecter'}
          </button>
          <p className="lien-acces">
            Vous êtes un partenaire ? <Link to="/backoffice/inscription">Créer un compte</Link>
          </p>
        </form>
      ) : (
        <form onSubmit={valider} className="carte-acces" noValidate>
          <button type="button" className="btn-texte retour-acces" onClick={() => { setEtape('identifiants'); setErreur(null); setInfo(null) }}>
            <Icone nom="gauche" taille={15} /> Retour
          </button>
          <span className="icone-acces">
            <Icone nom="bouclier" taille={26} />
          </span>
          <h2>Vérifiez votre boîte mail</h2>
          <p className="aide-acces">
            Un code à 6 chiffres vient d’être envoyé à <strong>{email.trim().toLowerCase()}</strong>. Il est valable 10 minutes et ne sert qu’une fois.
          </p>
          <input
            className="code-connexion"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            aria-label="Code à 6 chiffres"
            placeholder="••••••"
            autoFocus
          />
          <MessageErreur texte={erreur} />
          {info && <p className="info-acces" role="status">{info}</p>}
          <button type="submit" className="btn btn-primaire btn-bloc" disabled={envoi}>
            {envoi ? 'Vérification…' : 'Valider'}
          </button>
          <button type="button" className="btn-texte btn-bloc" onClick={() => void renvoyer()}>
            Je n’ai pas reçu le code : le renvoyer
          </button>
        </form>
      )}
    </CadreAcces>
  )
}

/** Mot de passe oublié : un lien valable 1 heure est envoyé par mail (même réponse que le compte existe ou non). */
export function PageMotDePasseOublie() {
  const location = useLocation()
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '')
  const [envoye, setEnvoye] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)

  async function soumettre(e: FormEvent) {
    e.preventDefault()
    setErreur(null)
    if (!emailValide(email)) return setErreur('Saisissez l’adresse e-mail de votre compte.')
    setEnvoi(true)
    try {
      await demanderReinitialisation(email.trim().toLowerCase())
      setEnvoye(true)
    } catch (err) {
      setErreur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <CadreAcces>
      {envoye ? (
        <div className="carte-acces">
          <span className="icone-acces succes">
            <Icone nom="courrier" taille={26} />
          </span>
          <h2>Vérifiez votre boîte mail</h2>
          <p className="aide-acces">
            Si un compte existe pour <strong>{email.trim().toLowerCase()}</strong>, un mail vient de lui être envoyé avec un lien pour choisir un nouveau mot de passe. Le lien est valable 1 heure.
          </p>
          <p className="aide-acces">Rien reçu ? Regardez dans les courriers indésirables, ou recommencez dans quelques minutes.</p>
          <Link to="/backoffice/connexion" className="btn btn-primaire btn-bloc">
            Retour à la connexion
          </Link>
        </div>
      ) : (
        <form onSubmit={soumettre} className="carte-acces" noValidate>
          <Link to="/backoffice/connexion" className="btn-texte retour-acces">
            <Icone nom="gauche" taille={15} /> Retour à la connexion
          </Link>
          <h2>Mot de passe oublié</h2>
          <p className="aide-acces">Indiquez l’adresse e-mail de votre compte : vous recevrez un lien pour choisir un nouveau mot de passe.</p>
          <label className="champ">
            <span className="etiquette">Adresse e-mail</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </label>
          <MessageErreur texte={erreur} />
          <button type="submit" className="btn btn-primaire btn-bloc" disabled={envoi}>
            {envoi ? 'Envoi…' : 'Recevoir le lien par mail'}
          </button>
        </form>
      )}
    </CadreAcces>
  )
}

/** Nouveau mot de passe depuis le lien reçu par mail (mot de passe oublié, ou compte créé par un agent). */
export function PageReinitialisation() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const jeton = params.get('jeton') ?? ''
  const [mdp, setMdp] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [tente, setTente] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  const differents = !!confirmation && confirmation !== mdp

  async function soumettre(e: FormEvent) {
    e.preventDefault()
    setTente(true)
    setErreur(null)
    if (!motDePasseSecurise(mdp)) return setErreur('Choisissez un mot de passe qui respecte toutes les règles.')
    if (mdp !== confirmation) return setErreur('Les deux mots de passe ne sont pas identiques.')
    setEnvoi(true)
    try {
      const r = await reinitialiserMotDePasse(jeton, mdp)
      navigate('/backoffice/connexion', { replace: true, state: { email: r.email, info: 'Mot de passe enregistré : connectez-vous avec le nouveau.' } })
    } catch (err) {
      setErreur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <CadreAcces>
      <form onSubmit={soumettre} className="carte-acces" noValidate>
        <h2>Choisir un nouveau mot de passe</h2>
        {!jeton ? (
          <>
            <MessageErreur texte="Lien incomplet : ouvrez le lien reçu par mail, ou demandez-en un nouveau." />
            <Link to="/backoffice/mot-de-passe-oublie" className="btn btn-primaire btn-bloc">
              Demander un nouveau lien
            </Link>
          </>
        ) : (
          <>
            <p className="aide-acces">Ce mot de passe remplacera l’ancien. Il doit être sécurisé.</p>
            <ChampMotDePasse libelle="Nouveau mot de passe" valeur={mdp} onChange={setMdp} autoComplete="new-password" erreur={tente && !motDePasseSecurise(mdp)} />
            <ReglesMotDePasse motDePasse={mdp} />
            <ChampMotDePasse
              libelle="Confirmez le mot de passe"
              valeur={confirmation}
              onChange={setConfirmation}
              autoComplete="new-password"
              erreur={differents || (tente && !confirmation)}
              aide={differents ? <span className="message-erreur">Les deux mots de passe ne sont pas identiques.</span> : undefined}
            />
            <MessageErreur texte={erreur} />
            <button type="submit" className="btn btn-primaire btn-bloc" disabled={envoi}>
              {envoi ? 'Enregistrement…' : 'Enregistrer le mot de passe'}
            </button>
            {erreur && /plus valable/.test(erreur) && (
              <Link to="/backoffice/mot-de-passe-oublie" className="btn btn-secondaire btn-bloc">
                Demander un nouveau lien
              </Link>
            )}
          </>
        )}
      </form>
    </CadreAcces>
  )
}

/**
 * Lien du mail « Confirmez la suppression de votre compte » (demande du 01/12) : un dernier bouton, puis le
 * compte est supprimé et la session fermée.
 */
export function PageSuppressionCompte() {
  const [params] = useSearchParams()
  const jeton = params.get('jeton') ?? ''
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  const [fait, setFait] = useState(false)

  async function confirmer() {
    setEnvoi(true)
    setErreur(null)
    try {
      await confirmerSuppressionCompte(jeton)
      setFait(true)
    } catch (err) {
      setErreur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <CadreAcces>
      <div className="carte-acces">
        <h2>{fait ? 'Compte supprimé' : 'Supprimer votre compte'}</h2>
        {fait ? (
          <>
            <p className="aide-acces">Votre compte Mira a bien été supprimé. Un dernier mail vous le confirme.</p>
            <Link to="/" className="btn btn-primaire btn-bloc">
              Retour à l’application
            </Link>
          </>
        ) : !jeton ? (
          <MessageErreur texte="Lien incomplet : ouvrez le lien reçu par mail, ou refaites la demande depuis « Mon compte »." />
        ) : (
          <>
            <p className="aide-acces">Cette action est définitive : votre compte et vos accès au back-office seront supprimés. Un partenaire perd aussi ses affiches, animations et spectacles.</p>
            <MessageErreur texte={erreur} />
            <button type="button" className="btn btn-danger btn-bloc" onClick={() => void confirmer()} disabled={envoi || !!erreur}>
              {envoi ? 'Suppression…' : 'Supprimer définitivement mon compte'}
            </button>
            <Link to="/backoffice" className="btn btn-secondaire btn-bloc">
              Annuler et garder mon compte
            </Link>
          </>
        )}
      </div>
    </CadreAcces>
  )
}

type Dispo = { verifie: string; libre?: boolean; valide?: boolean; enCours: boolean }

/**
 * Vérifie en direct (après une courte pause de saisie) qu'une valeur est libre auprès de l'API :
 * nom de structure, ou adresse e-mail (déjà utilisée ? domaine qui reçoit des mails ?).
 */
function useDisponibilite(type: 'structure' | 'email', valeur: string, actif: boolean): Dispo {
  const [etat, setEtat] = useState<Dispo>({ verifie: '', enCours: false })
  const dernier = useRef('')
  useEffect(() => {
    const v = valeur.trim().toLowerCase()
    if (!actif || !v) return
    dernier.current = v
    setEtat((e) => ({ ...e, enCours: true }))
    const id = window.setTimeout(() => {
      verifierDisponibilite(type === 'email' ? { email: v } : { structure: valeur.trim() })
        .then((r) => {
          if (dernier.current !== v) return
          setEtat(type === 'email' ? { verifie: v, libre: r.emailLibre, valide: r.emailValide, enCours: false } : { verifie: v, libre: r.structureLibre, enCours: false })
        })
        .catch(() => dernier.current === v && setEtat({ verifie: v, enCours: false }))
    }, 450)
    return () => window.clearTimeout(id)
  }, [type, valeur, actif])
  return valeur.trim().toLowerCase() === etat.verifie ? etat : { verifie: '', enCours: actif && !!valeur.trim() }
}

/** Inscription d'un partenaire : compte inactif tant qu'un agent ne l'a pas vérifié (BF-34, BNF-20, BNF-23). */
export function PageInscription() {
  const [envoye, setEnvoye] = useState(false)
  const [altcha, setAltcha] = useState<string | null>(null)
  const [erreurServeur, setErreurServeur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  const [tente, setTente] = useState(false)
  const [f, setF] = useState({ nomStructure: '', secteur: '', adresse: '', contactNom: '', contactTelephone: '', email: '', mdp: '', confirmation: '', rgpd: false })
  const maj = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const structure = useDisponibilite('structure', f.nomStructure, f.nomStructure.trim().length >= 2)
  const courriel = useDisponibilite('email', f.email, emailValide(f.email))
  const erreurs = {
    nomStructure: !f.nomStructure.trim() || structure.libre === false,
    secteur: !f.secteur,
    adresse: !f.adresse.trim(),
    contactNom: !f.contactNom.trim(),
    contactTelephone: !!f.contactTelephone.trim() && !normaliserTelephone(f.contactTelephone),
    email: !emailValide(f.email) || courriel.libre === false || courriel.valide === false,
    mdp: !motDePasseSecurise(f.mdp),
    confirmation: f.confirmation !== f.mdp || !f.confirmation,
    rgpd: !f.rgpd,
  }
  const valide = !Object.values(erreurs).some(Boolean) && !!altcha

  /** Envoi à l'API : le compte est créé « en attente » et les agents sont prévenus par mail. */
  async function soumettre(e: FormEvent) {
    e.preventDefault()
    setTente(true)
    setErreurServeur(null)
    if (!valide || !altcha) return
    setEnvoi(true)
    try {
      await inscrirePartenaire({
        nomStructure: f.nomStructure.trim(),
        secteur: f.secteur,
        adresse: f.adresse.trim(),
        contactNom: f.contactNom.trim(),
        contactTelephone: telephoneComplet(f.contactTelephone),
        email: f.email.trim().toLowerCase(),
        motDePasse: f.mdp,
        rgpd: true,
        altcha,
      })
      setEnvoye(true)
    } catch (err) {
      setErreurServeur(messageErreur(err))
    } finally {
      setEnvoi(false)
    }
  }

  const champ = (k: keyof typeof erreurs, libelle: string, input: ReactNode, aide?: ReactNode) => (
    <label className={`champ ${tente && erreurs[k] ? 'erreur' : ''}`}>
      <span className="etiquette">{libelle}</span>
      {input}
      {aide}
    </label>
  )

  /** Retour de la vérification en direct, sous le champ. */
  const retour = (d: Dispo, textes: { libre: string; pris: string; invalide?: string }) => {
    if (d.enCours) return <span className="aide verification">Vérification…</span>
    if (d.valide === false && textes.invalide) return <span className="message-erreur">{textes.invalide}</span>
    if (d.libre === false) return <span className="message-erreur">{textes.pris}</span>
    if (d.libre) return <span className="aide disponible"><Icone nom="check" taille={12} /> {textes.libre}</span>
    return null
  }

  if (envoye)
    return (
      <CadreAcces>
        <div className="carte-acces">
          <span className="icone-acces succes">
            <Icone nom="check" taille={26} />
          </span>
          <h2>Demande envoyée</h2>
          <p className="aide-acces">
            Votre compte est créé mais reste inactif tant qu’un agent de la mairie ne l’a pas vérifié. Un mail de confirmation vient de vous être envoyé ; vous recevrez aussi la décision par mail.
          </p>
          <ol className="frise">
            <li className="fait">
              <span>1</span>Inscription
            </li>
            <li className="courant">
              <span>2</span>Vérification par la mairie
            </li>
            <li>
              <span>3</span>Acceptation de la charte
            </li>
            <li>
              <span>4</span>Création d’affiches
            </li>
          </ol>
          <Link to="/backoffice/connexion" className="btn btn-primaire btn-bloc">
            Retour à la connexion
          </Link>
        </div>
      </CadreAcces>
    )

  return (
    <CadreAcces>
      <form className="carte-acces large" onSubmit={soumettre} noValidate>
        <h2>Créer un compte partenaire</h2>
        <p className="aide-acces">Musées, commerces, clubs, organisateurs : promouvez vos événements avec vos propres affiches en réalité augmentée.</p>
        <div className="grille-champs">
          {champ(
            'nomStructure',
            'Nom de la structure',
            <input value={f.nomStructure} onChange={maj('nomStructure')} maxLength={150} />,
            retour(structure, { libre: 'Nom disponible', pris: 'Une structure de ce nom a déjà un compte : connectez-vous, ou contactez la mairie.' }),
          )}
          {champ(
            'secteur',
            'Secteur d’activité',
            <select value={f.secteur} onChange={maj('secteur')}>
              <option value="">Choisir…</option>
              {SECTEURS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>,
          )}
          <div className="pleine">{champ('adresse', 'Adresse', <input value={f.adresse} onChange={maj('adresse')} maxLength={255} autoComplete="street-address" />)}</div>
          {champ('contactNom', 'Personne de contact', <input value={f.contactNom} onChange={maj('contactNom')} maxLength={100} autoComplete="name" />)}
          <ChampTelephone valeur={f.contactTelephone} onChange={(contactTelephone) => setF({ ...f, contactTelephone })} tente={tente} />
          <div className="pleine">
            {champ(
              'email',
              'E-mail de connexion',
              <input type="email" value={f.email} onChange={maj('email')} autoComplete="email" />,
              f.email.trim() && !emailValide(f.email) ? (
                <span className="message-erreur">Adresse e-mail incomplète (ex. contact@structure.fr).</span>
              ) : (
                retour(courriel, {
                  libre: 'Adresse valide et disponible',
                  pris: 'Un compte existe déjà avec cette adresse : connectez-vous, ou utilisez « Mot de passe oublié ».',
                  invalide: 'Cette adresse ne peut pas recevoir de mails : vérifiez ce qui suit « @ ».',
                })
              ),
            )}
          </div>
          <ChampMotDePasse libelle="Mot de passe" valeur={f.mdp} onChange={(mdp) => setF({ ...f, mdp })} autoComplete="new-password" erreur={tente && erreurs.mdp} />
          <ChampMotDePasse
            libelle="Confirmez le mot de passe"
            valeur={f.confirmation}
            onChange={(confirmation) => setF({ ...f, confirmation })}
            autoComplete="new-password"
            erreur={(tente && erreurs.confirmation) || (!!f.confirmation && f.confirmation !== f.mdp)}
            aide={f.confirmation && f.confirmation !== f.mdp ? <span className="message-erreur">Les deux mots de passe ne sont pas identiques.</span> : undefined}
          />
          <div className="pleine">
            <ReglesMotDePasse motDePasse={f.mdp} />
          </div>
        </div>
        <div className="rgpd">
          <Icone nom="info" taille={16} />
          <p>
            Données collectées : structure et personne de contact, uniquement pour gérer votre compte et vous notifier les décisions. Conservation : durée du
            partenariat, puis suppression des comptes inactifs. Droits d’accès, de rectification et de suppression auprès de la Ville.
          </p>
        </div>
        <label className={`case ${tente && erreurs.rgpd ? 'erreur' : ''}`}>
          <input type="checkbox" checked={f.rgpd} onChange={(e) => setF({ ...f, rgpd: e.target.checked })} />
          J’ai pris connaissance de l’information sur le traitement de mes données.
        </label>
        <Altcha onChange={setAltcha} />
        {tente && !valide && <MessageErreur texte={`Complétez les champs signalés${!altcha ? ' et la vérification anti-robot' : ''}.`} />}
        <MessageErreur texte={erreurServeur} />
        <button type="submit" className="btn btn-primaire btn-bloc" disabled={envoi}>
          {envoi ? 'Envoi…' : 'Envoyer ma demande'}
        </button>
        <p className="lien-acces">
          Déjà inscrit ? <Link to="/backoffice/connexion">Se connecter</Link>
        </p>
      </form>
    </CadreAcces>
  )
}
