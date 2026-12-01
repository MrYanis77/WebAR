import { lazy, Suspense, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { CATEGORIES_LIEU, RAYON_PAR_DEFAUT_M } from '../../commun/constantes'
import { Icone } from '../../commun/Icone'
import { messageErreur } from '../../commun/api'
import { attendreControle, enregistrerAnimation, enregistrerLieu, importerFichier, nomProprietaire, proposerLieu, supprimerLieu, useEtat, validerLieu } from '../../commun/store'
import type { Animation, Lieu, Texte3 } from '../../commun/types'
import { ChoixPosition } from '../composants/ChoixPosition'
import { SonEtDuree, useReglagesModele } from '../composants/atelier/OutilsAtelier'
import { proprietaireDe, useSession } from '../session'
import { DialogueMotif, DialogueSuppression, maintenantLocal, Onglets, SectionRecap, toastApresNavigation, useToast } from '../ui'
import { badgeValidation } from './PageLieux'

const AtelierMonument = lazy(() => import('../composants/atelier/AtelierMonument'))

const ETAPES = [
  { titre: 'Lieu', intro: 'Le lieu du spectacle : ce que le visiteur lit sur la carte et sur la fiche.' },
  { titre: 'Position GPS', intro: 'Cherchez l’adresse ou cliquez sur la carte, au centre du lieu. Réglez ensuite le rayon : c’est la zone où le visiteur pourra voir le spectacle.' },
  { titre: 'Animation 3D', intro: 'Choisissez le modèle 3D du spectacle et placez-le sur la carte, puis ajoutez un son si besoin.' },
  // Fin de la création : un formulaire qui récapitule le spectacle, modifiable sur place (retours).
  { titre: 'Récapitulatif', intro: 'Vérifiez votre spectacle et ses dates, puis publiez-le pour le montrer sur la carte des visiteurs.' },
]

const versLocal = (iso?: string) => (iso ? iso.slice(0, 16) : '')

function lieuVide(): Lieu {
  const vide: Texte3 = { fr: '', en: '', de: '' }
  return { id: '', nom: '', nomCourt: '', categorie: { ...vide }, adresse: '', description: { ...vide }, latitude: 47.5085, longitude: 6.8005, rayonM: RAYON_PAR_DEFAUT_M, actif: false, accesLibre: true }
}

/** Les spectacles sont chargés depuis l'API avant d'ouvrir l'éditeur (lien direct vers /lieux/:id). */
export default function PageEditeurMonument() {
  const { id } = useParams()
  const { chargement } = useEtat()
  if (chargement) return <div className="bo-defilement">Chargement…</div>
  return <EditeurMonument key={id ?? 'nouveau'} id={id} />
}

/**
 * Création d'un spectacle en 4 étapes, sur le même modèle que la création d'affiche : la fiche de son lieu,
 * sa position GPS et son rayon, son animation 3D (réglée dans l'atelier spectacle : modèle, position
 * autour du bâtiment, rotation, taille), puis un formulaire récapitulatif, modifiable, pour publier.
 */
function EditeurMonument({ id }: { id?: string }) {
  const etat = useEtat()
  const session = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const existant = etat.lieux.find((x) => x.id === id)
  const demande = location.state as { etape?: number; animationId?: string; creation?: boolean } | null
  const etapeDemandee = demande?.etape
  // Spectacle existant (« Modifier ») : il s'ouvre sur son récapitulatif, modifiable ; nouveau : étape 1.
  const [etape, setEtape] = useState(etapeDemandee ?? (existant ? ETAPES.length : 1))
  // Création : les étapes guident pas à pas. Modification (« Modifier ») : un récapitulatif complet, dont
  // chaque section ouvre sa page (fiche, position GPS, studio 3D) ; aucune frise d'étapes (audit du 01/12).
  const [creation] = useState(() => !existant || !!demande?.creation)
  const agent = session.role === 'AGENT'
  const [refus, setRefus] = useState(false)
  const [l, setL] = useState<Lieu>(() => existant ?? lieuVide())
  const [langue, setLangue] = useState<keyof Texte3>('fr')
  const [tente, setTente] = useState(false)
  const [envoi, setEnvoi] = useState<string | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [suppression, setSuppression] = useState(false)
  const maj = (p: Partial<Lieu>) => setL((x) => ({ ...x, ...p }))

  // ------------------------------------------------------------ animation du monument (étape 3)
  const animations = l.id ? etat.animations.filter((x) => x.lieuId === l.id) : []
  const nouvelleAnimation = (): Animation => ({
    id: '',
    proprietaireId: proprietaireDe(session),
    titre: '',
    type: 'LIEU',
    lieuId: l.id,
    declencheur: 'MONUMENT',
    dureeS: 300,
    debut: maintenantLocal(),
    statut: 'BROUILLON',
    transcription: { fr: '', en: '', de: '' },
    lancements: 0,
    modifieLe: maintenantLocal(),
  })
  // Depuis la liste : une animation précise, ou une nouvelle (animationId vide) ; sinon la première du monument.
  const [anim, setAnim] = useState<Animation>(() => {
    const choisie = demande?.animationId === undefined ? animations[0] : animations.find((x) => x.id === demande.animationId)
    return choisie ? { ...choisie } : nouvelleAnimation()
  })
  const animEnregistree = useRef(JSON.stringify(anim))
  const majAnim = (p: Partial<Animation>) => setAnim((x) => ({ ...x, ...p }))
  const fichierModele = etat.fichiers.find((f) => f.id === anim.modeleId)
  const modele = useReglagesModele(fichierModele)
  /** Une animation existe (enregistrée) ou est en préparation (modèle choisi). */
  const avecAnimation = !!anim.id || !!anim.modeleId
  const animModifiee = JSON.stringify(anim) !== animEnregistree.current || modele.modifie
  const verrou = anim.statut === 'SUSPENDUE' || anim.statut === 'RETIREE'

  if (id && !existant && !l.id) {
    return (
      <div className="bo-defilement">
        <p>Spectacle introuvable.</p>
        <Link to="/backoffice/lieux">Retour aux spectacles</Link>
      </div>
    )
  }

  const ficheComplete = !!(l.nom.trim() && l.nomCourt.trim() && l.adresse.trim() && l.description.fr.trim() && l.categorie.fr.trim())
  const erreursAnim = {
    modele: avecAnimation && !anim.modeleId,
    transcription: !!anim.sonId && !anim.transcription.fr.trim(),
    dates: !!anim.fin && anim.fin <= anim.debut,
    duree: !(anim.dureeS >= 5 && anim.dureeS <= 1800),
  }
  const animValide = !avecAnimation || !Object.values(erreursAnim).some(Boolean)
  const langues = (['fr', 'en', 'de'] as const).filter((k) => l.description[k].trim()).length

  /** Visuel de la fiche : image importée puis contrôlée par l'API (sharp). */
  async function importerVisuel(fichier: File) {
    setErreur(null)
    setEnvoi('visuel')
    try {
      const cree = await importerFichier(fichier, 'LIEU')
      const f = await attendreControle(cree.id)
      if (f.statutControle === 'REFUSE') throw new Error(`Visuel refusé : ${f.raisonRefus ?? 'format non reconnu'}.`)
      maj({ visuelId: f.id, image: f.url })
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setEnvoi(null)
    }
  }

  /** Enregistre le spectacle (son lieu : création ou modification) ; renvoie le lieu à jour. */
  async function enregistrerMonument(p: Partial<Lieu> = {}): Promise<Lieu> {
    const r = await enregistrerLieu({ ...l, ...p })
    setL((x) => ({ ...x, ...p, id: r.id }))
    return r
  }

  /** Enregistre l'animation (et les réglages de son modèle) si elle existe et a changé. */
  async function enregistrerAnim(lieuId: string, publier = false) {
    if (!avecAnimation || verrou || (!animModifiee && !publier)) return
    if (fichierModele) await modele.enregistrer()
    // Le titre de l'animation est le nom du spectacle (plus de second titre à saisir : audit du 30/11).
    const envoyee: Animation = { ...anim, lieuId, titre: (l.nom.trim() || l.nomCourt.trim()).slice(0, 120) }
    const r = await enregistrerAnimation(envoyee, publier)
    const suivante = { ...envoyee, id: r.id, statut: r.statut }
    animEnregistree.current = JSON.stringify(suivante)
    setAnim(suivante)
  }

  async function executer(action: () => Promise<void>, succes?: string) {
    setErreur(null)
    setEnvoi('enregistrement')
    try {
      await action()
      if (succes) toast.afficher(succes)
      return true
    } catch (e) {
      setErreur(messageErreur(e))
      return false
    } finally {
      setEnvoi(null)
    }
  }

  /** Étape suivante : le spectacle est créé en quittant l'étape 2 (l'animation lui est rattachée). */
  async function suivant() {
    setTente(true)
    if (etape === 1 && !ficheComplete) return setErreur('Complétez les champs signalés : nom, nom court, adresse, catégorie et présentation en français.')
    if (etape === 3 && !animValide) return
    setTente(false)
    if (etape === 1 && !l.id) return (setErreur(null), setEtape(2))
    const ok = await executer(async () => {
      const r = await enregistrerMonument()
      if (etape === 3) await enregistrerAnim(r.id)
      if (!l.id) navigate(`/backoffice/lieux/${r.id}`, { replace: true, state: { etape: 3, creation: true } })
    })
    if (ok && l.id) setEtape(Math.min(ETAPES.length, etape + 1))
  }

  /**
   * Champs à corriger avant d'enregistrer ou de publier. Dans le récapitulatif, on reste sur place (les
   * champs y sont modifiables) ; seuls les réglages de l'atelier renvoient à l'étape 3.
   */
  function verifier(): boolean {
    setTente(true)
    if (!ficheComplete) {
      if (etape !== ETAPES.length) setEtape(1)
      setErreur('Complétez les champs signalés : nom, nom court, adresse, catégorie et présentation en français.')
      return false
    }
    if (!animValide) {
      if (etape !== ETAPES.length || !erreursAnim.dates) setEtape(3)
      setErreur(erreursAnim.dates ? 'La fin de l’animation doit être postérieure à sa sortie.' : null)
      return false
    }
    return true
  }

  async function sauver() {
    if (!verifier()) return
    const ok = await executer(async () => {
      const r = await enregistrerMonument()
      await enregistrerAnim(r.id)
    })
    // Retour à la liste des spectacles, où le message de confirmation s'affiche.
    if (ok) {
      toastApresNavigation(`Spectacle « ${l.nomCourt || l.nom} » enregistré`)
      navigate('/backoffice/lieux')
    }
  }

  /**
   * Publication (agent) : le spectacle devient visible sur la carte et son animation est activée.
   * Partenaire : le spectacle est enregistré puis proposé à la mairie, qui le valide.
   */
  async function publier() {
    if (!verifier()) return
    const ok = await executer(async () => {
      const r = await enregistrerMonument(agent ? { actif: true } : {})
      await enregistrerAnim(r.id, agent && anim.statut !== 'PUBLIEE')
      if (!agent) await proposerLieu(r.id)
    })
    if (ok) {
      toastApresNavigation(agent ? `« ${l.nomCourt || l.nom} » visible sur la carte${avecAnimation ? ', animation active' : ''}` : `« ${l.nomCourt || l.nom} » proposé à la mairie : vous serez prévenu de sa décision par mail`)
      navigate('/backoffice/lieux')
    }
  }

  /** Agent : validation ou refus d'un spectacle proposé par un partenaire. */
  async function decider(decision: 'VALIDE' | 'REFUSE', motif?: string) {
    const ok = await executer(async () => {
      const r = await validerLieu(l.id, decision, motif)
      setL((x) => ({ ...x, validation: r.validation, actif: r.actif, motifValidation: r.motifValidation }))
    })
    if (ok) {
      toastApresNavigation(decision === 'VALIDE' ? `« ${l.nomCourt || l.nom} » validé : visible sur la carte` : `« ${l.nomCourt || l.nom} » refusé — partenaire prévenu`)
      navigate('/backoffice/lieux')
    }
  }

  /** Page d'une section (modification) validée : retour au récapitulatif, sans rien enregistrer encore. */
  function revenirAuRecap() {
    setTente(true)
    if (etape === 1 && !ficheComplete) return setErreur('Complétez les champs signalés : nom, nom court, adresse, catégorie et présentation en français.')
    if (etape === 3 && !animValide) return
    setTente(false)
    setErreur(null)
    setEtape(ETAPES.length)
  }

  function choisirAnimation(animationId: string) {
    const choisie = animations.find((x) => x.id === animationId)
    const suivante = choisie ? { ...choisie } : nouvelleAnimation()
    setAnim(suivante)
    animEnregistree.current = choisie ? JSON.stringify(suivante) : JSON.stringify(nouvelleAnimation())
  }

  const pleineLargeur = etape === 2 || etape === 3
  const infoEtape = ETAPES[etape - 1]
  const controle = (ok: boolean, texte: string, facultatif = false) => (
    <li className={ok ? 'ok' : facultatif ? 'alerte' : 'ko'}>
      <Icone nom={ok ? 'check' : facultatif ? 'alerte' : 'fermer'} taille={14} /> {texte}
    </li>
  )

  return (
    <>
      <header className="bo-entete">
        <div>
          <Link to="/backoffice/lieux" className="fil-ariane">
            <Icone nom="gauche" taille={14} /> Tous les spectacles
          </Link>
          <h1>{existant ? existant.nom : 'Nouveau spectacle'}</h1>
        </div>
        <div className="bo-entete-actions">
          {l.id && badgeValidation(l)}
          {l.id && (
            <button type="button" className="btn btn-texte-danger" onClick={() => setSuppression(true)}>
              <Icone nom="poubelle" taille={15} /> Supprimer
            </button>
          )}
          <button type="button" className="btn btn-fantome" onClick={() => void sauver()} disabled={!!envoi}>
            {envoi === 'enregistrement' ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </header>
      <div className={`editeur-affiche ${pleineLargeur ? 'pleine-largeur' : ''}`}>
        <div className="editeur-formulaire">
          {/* Les étapes ne guident que la création ; en modification, le récapitulatif mène à chaque page. */}
          {creation && (
            <ol className="etapes-editeur">
              {ETAPES.map((e, i) => (
                <li key={e.titre} className={etape === i + 1 ? 'actif' : etape > i + 1 ? 'fait' : ''}>
                  <button type="button" onClick={() => (l.id || i + 1 < etape ? setEtape(i + 1) : undefined)} aria-current={etape === i + 1 ? 'step' : undefined}>
                    <span>{etape > i + 1 ? <Icone nom="check" taille={13} /> : i + 1}</span>
                    <strong>{e.titre}</strong>
                  </button>
                </li>
              ))}
            </ol>
          )}

          {/* Spectacle d'un partenaire : où en est sa validation par la mairie. */}
          {l.id && l.proprietaireId && l.validation !== 'VALIDE' && (
            <div className={`bandeau-validation ${l.validation === 'PROPOSE' ? 'propose' : l.validation === 'REFUSE' ? 'refuse' : ''}`}>
              <Icone nom={l.validation === 'REFUSE' ? 'alerte' : 'info'} taille={18} />
              <div>
                <strong>
                  {l.validation === 'PROPOSE'
                    ? agent
                      ? `Spectacle proposé par ${nomProprietaire(etat, l.proprietaireId)} : à valider`
                      : 'Proposé à la mairie : en attente de validation'
                    : l.validation === 'REFUSE'
                      ? 'Refusé par la mairie'
                      : agent
                        ? `Brouillon de ${nomProprietaire(etat, l.proprietaireId)} (pas encore proposé)`
                        : 'Brouillon : pas encore proposé à la mairie'}
                </strong>
                <small>
                  {l.validation === 'REFUSE' && l.motifValidation
                    ? `Motif : ${l.motifValidation}. Corrigez puis proposez de nouveau.`
                    : agent
                      ? 'Vérifiez la fiche, la position et l’animation, puis validez : le spectacle apparaîtra sur la carte.'
                      : 'Il reste invisible des visiteurs tant que la mairie ne l’a pas validé. Une modification le renvoie en vérification.'}
                </small>
              </div>
              {agent && l.validation === 'PROPOSE' && (
                <span className="actions-ligne">
                  <button type="button" className="btn btn-primaire petit" onClick={() => void decider('VALIDE')} disabled={!!envoi}>
                    <Icone nom="check" taille={13} /> Valider
                  </button>
                  <button type="button" className="btn btn-fantome petit" onClick={() => setRefus(true)} disabled={!!envoi}>
                    Refuser
                  </button>
                </span>
              )}
            </div>
          )}

          <section className="section-editeur">
            <div className="tete-etape">
              {creation ? (
                <span className="eyebrow">
                  Étape {etape} sur {ETAPES.length}
                </span>
              ) : (
                etape < ETAPES.length && (
                  <button type="button" className="btn btn-texte petit retour-recap" onClick={revenirAuRecap}>
                    <Icone nom="gauche" taille={14} /> Retour au récapitulatif
                  </button>
                )
              )}
              <h2>{etape === 1 ? 'Le lieu du spectacle' : etape === 2 ? 'Position GPS du spectacle' : etape === 3 ? 'Animation 3D — atelier spectacle' : 'Récapitulatif du spectacle'}</h2>
              <p className="intro-etape">{infoEtape.intro}</p>
              {etape === 3 && (
                <p className="indication-rotation">
                  <Icone nom="pivoter" taille={15} /> Pour faire pivoter la vue de la carte : <kbd>clic droit</kbd> + glisser.
                </p>
              )}
            </div>
            {erreur && (
              <p className="erreur-acces" role="alert">
                <Icone nom="alerte" taille={15} />
                {erreur}
              </p>
            )}

            {etape === 1 && (
              <>
                <div className="bloc-etape">
                  <h3>Identité</h3>
                  <div className="grille-champs">
                    <label className={`champ ${tente && !l.nom.trim() ? 'erreur' : ''}`}>
                      <span className="etiquette">Nom du lieu</span>
                      <input value={l.nom} onChange={(e) => maj({ nom: e.target.value })} maxLength={150} placeholder="Ex. Château des Ducs de Wurtemberg" />
                    </label>
                    <label className={`champ ${tente && !l.nomCourt.trim() ? 'erreur' : ''}`}>
                      <span className="etiquette">
                        Nom court <small>Affiché sur la carte</small>
                      </span>
                      <input value={l.nomCourt} onChange={(e) => maj({ nomCourt: e.target.value })} maxLength={20} placeholder="Ex. Château" />
                    </label>
                    <label className={`champ pleine ${tente && !l.adresse.trim() ? 'erreur' : ''}`}>
                      <span className="etiquette">Adresse</span>
                      <input value={l.adresse} onChange={(e) => maj({ adresse: e.target.value })} placeholder="Ex. Rue du Château, 25200 Montbéliard" />
                    </label>
                  </div>
                  <label className="case">
                    <input type="checkbox" checked={l.accesLibre} onChange={(e) => maj({ accesLibre: e.target.checked })} />
                    Accès libre (indiqué sur la fiche)
                  </label>
                </div>
                <div className="bloc-etape">
                  <ChoixCategorie valeur={l.categorie} onChange={(categorie) => maj({ categorie })} erreur={tente && !l.categorie.fr.trim()} />
                </div>
                <fieldset className={`bloc-etape transcriptions ${tente && !l.description.fr.trim() ? 'erreur' : ''}`}>
                  <legend>Présentation</legend>
                  {/* Les trois onglets étaient mal compris (« à quoi servent les deux autres ? ») : leur rôle est dit. */}
                  <p className="aide-champ">
                    Le français est obligatoire. L’anglais et l’allemand sont facultatifs : ils s’affichent aux visiteurs dont le téléphone est réglé dans cette langue (sinon, ils lisent le français).
                  </p>
                  <Onglets
                    valeur={langue}
                    onChange={setLangue}
                    options={[
                      { id: 'fr', libelle: `Français (obligatoire)${l.description.fr ? ' ✓' : ''}` },
                      { id: 'en', libelle: `English (facultatif)${l.description.en ? ' ✓' : ''}` },
                      { id: 'de', libelle: `Deutsch (facultatif)${l.description.de ? ' ✓' : ''}` },
                    ]}
                  />
                  <label className="champ">
                    <span className="etiquette">Présentation du lieu {langue !== 'fr' && <small>Traduction</small>}</span>
                    <textarea rows={5} value={l.description[langue]} onChange={(e) => maj({ description: { ...l.description, [langue]: e.target.value } })} />
                  </label>
                </fieldset>
                <div className="bloc-etape photos-facade">
                  <div>
                    <strong>Visuel de la fiche</strong>
                    <p>Photo affichée sur la carte et la fiche du spectacle (PNG, JPEG ou WebP).</p>
                  </div>
                  <div className="vignettes">
                    {l.image && <img src={l.image} alt="" />}
                    <label className="ajout-photo" aria-label="Choisir le visuel">
                      {envoi === 'visuel' ? <span className="spinner" /> : <Icone nom={l.image ? 'crayon' : 'plus'} taille={18} />}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={!!envoi}
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void importerVisuel(f)
                          e.target.value = ''
                        }}
                      />
                    </label>
                  </div>
                </div>
              </>
            )}

            {etape === 2 && (
              <div className="position-monument">
                <ChoixPosition latitude={l.latitude} longitude={l.longitude} rayonM={l.rayonM} rechercheInitiale={l.adresse} onChange={(latitude, longitude) => maj({ latitude, longitude })} />
                <div className="bloc-etape">
                  <label className="champ">
                    <span className="etiquette">
                      Rayon de proximité <small>{l.rayonM} m</small>
                    </span>
                    <input type="range" min={20} max={300} step={5} value={l.rayonM} onChange={(e) => maj({ rayonM: Number(e.target.value) })} />
                    <span className="aide">Message « Vous êtes arrivé » et lancement de l’animation dans ce rayon (50 m par défaut).</span>
                  </label>
                  <small className="aide-champ">
                    Point du monument : {l.latitude.toFixed(6)}, {l.longitude.toFixed(6)}. L’animation 3D se place ensuite autour de ce point.
                  </small>
                </div>
              </div>
            )}

            {etape === 3 && (
              <>
                <div className="atelier-etape">
                  <Suspense
                    fallback={
                      <div className="atelier-chargement">
                        <span className="spinner" /> Ouverture de l’atelier…
                      </div>
                    }
                  >
                    <AtelierMonument
                      animation={anim}
                      onAnimation={majAnim}
                      reglages3d={modele.reglages}
                      onReglages3d={modele.setReglages}
                      lieu={l}
                      desactive={verrou}
                      erreurModele={tente && erreursAnim.modele}
                      son={
                        <>
                          <SonEtDuree animation={anim} onChange={majAnim} desactive={verrou} tente={tente} />
                          <label className="champ">
                            <span className="etiquette">Lancement</span>
                            <select value={anim.declencheur} onChange={(e) => majAnim({ declencheur: e.target.value as Animation['declencheur'] })} disabled={verrou}>
                              <option value="MONUMENT">Automatique dès que le visiteur arrive dans le rayon</option>
                              <option value="MANUEL">Le visiteur appuie sur « Lancer » dans le rayon</option>
                            </select>
                          </label>
                        </>
                      }
                      entete={
                        (animations.length > 1 || verrou) && (
                        <div className="choix-animation">
                          {animations.length > 1 && (
                            <label className="champ">
                              <span className="etiquette">Animation du spectacle</span>
                              <select value={anim.id} onChange={(e) => choisirAnimation(e.target.value)}>
                                {animations.map((x) => (
                                  <option key={x.id} value={x.id}>
                                    {x.titre} · du {new Date(x.debut).toLocaleDateString('fr-FR')}
                                    {x.statut === 'PUBLIEE' ? '' : x.statut === 'BROUILLON' ? ' (brouillon)' : ' (suspendue)'}
                                  </option>
                                ))}
                                <option value="">+ Nouvelle animation</option>
                              </select>
                            </label>
                          )}
                          {verrou && (
                            <p className="note-partage">
                              <Icone nom="cadenas" taille={14} /> Animation {anim.statut === 'SUSPENDUE' ? 'suspendue' : 'retirée'} par la modération.
                            </p>
                          )}
                        </div>
                        )
                      }
                    />
                  </Suspense>
                </div>
                {!avecAnimation && (
                  <p className="note-partage">
                    <Icone nom="info" taille={14} /> Sans modèle 3D, le spectacle n’aura pas d’animation : vous pourrez en ajouter une plus tard.
                  </p>
                )}
                {tente && !animValide && (
                  <p className="erreur-acces" role="alert">
                    <Icone nom="alerte" taille={15} />
                    {erreursAnim.modele ? 'Choisissez le modèle 3D de l’animation.' : erreursAnim.transcription ? 'Ajoutez la transcription française du son (accessibilité).' : 'La durée doit être comprise entre 5 et 1 800 secondes.'}
                  </p>
                )}
              </>
            )}

            {etape === 4 && (
              <>
                {/* Récapitulatif complet : chaque partie du spectacle, résumée, avec le bouton qui ouvre sa page
                    (fiche et traductions, position GPS, studio 3D). Les champs courants restent modifiables dessous. */}
                <div className="recap-sections">
                  <SectionRecap
                    icone="pin"
                    titre="Fiche du lieu"
                    lignes={[
                      ['Nom', l.nom || '—'],
                      ['Catégorie', l.categorie.fr || '—'],
                      ['Adresse', l.adresse || '—'],
                      ['Langues', `${langues}/3`],
                      ['Photo', l.image ? 'oui' : 'aucune'],
                    ]}
                    alerte={!ficheComplete ? 'Fiche incomplète' : langues < 3 ? 'Traductions anglaise et allemande conseillées' : undefined}
                    bouton="Modifier la fiche"
                    onOuvrir={() => setEtape(1)}
                  />
                  <SectionRecap
                    icone="carte"
                    titre="Position GPS et rayon"
                    lignes={[
                      ['Point', `${l.latitude.toFixed(5)}, ${l.longitude.toFixed(5)}`],
                      ['Rayon', `${l.rayonM} m`],
                    ]}
                    bouton="Modifier la position"
                    onOuvrir={() => setEtape(2)}
                  />
                  <SectionRecap
                    icone="cube"
                    titre="Animation 3D (studio)"
                    lignes={
                      avecAnimation
                        ? [
                            ['Modèle', fichierModele?.nomOriginal ?? (anim.modeleId ? 'modèle choisi' : '—')],
                            ['Animations', (fichierModele?.clips?.length ?? 0) > 1 ? (anim.clipIndice === undefined ? 'toutes fusionnées' : 'une seule') : (fichierModele?.clips?.length ?? 0) === 1 ? '1' : 'aucune'],
                            ['Son', anim.sonId ? (etat.fichiers.find((x) => x.id === anim.sonId)?.nomOriginal ?? 'oui') : 'aucun'],
                            ['Durée', `${anim.dureeS} s`],
                            ['Lancement', anim.declencheur === 'MANUEL' ? 'par le visiteur' : 'automatique'],
                          ]
                        : [['Animation', 'aucune']]
                    }
                    alerte={avecAnimation && !!anim.sonId && !anim.transcription.fr.trim() ? 'Transcription française du son manquante' : !avecAnimation ? 'Ajoutez un modèle 3D pour animer le spectacle' : undefined}
                    bouton={avecAnimation ? 'Ouvrir le studio 3D' : 'Ajouter une animation 3D'}
                    onOuvrir={() => setEtape(3)}
                  />
                </div>
                <div className="recap-formulaire">
                  <fieldset className={`bloc-recap ${tente && !ficheComplete ? 'erreur' : ''}`}>
                    <legend>
                      <Icone nom="pin" taille={16} /> Le lieu
                    </legend>
                    <div className="ligne-recap">
                      {l.image ? <img src={l.image} alt="" className="vignette-recap large" /> : <span className="vignette-recap large vide"><Icone nom="image" taille={20} /></span>}
                      <div>
                        <strong>{l.image ? 'Photo de la fiche' : 'Aucune photo'}</strong>
                        <small>Affichée sur la carte et la fiche du spectacle.</small>
                      </div>
                      <label className="btn btn-fantome petit bouton-fichier">
                        {envoi === 'visuel' ? <span className="spinner" /> : <Icone nom="crayon" taille={13} />} {l.image ? 'Changer' : 'Ajouter'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={!!envoi}
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            if (f) void importerVisuel(f)
                            e.target.value = ''
                          }}
                        />
                      </label>
                    </div>
                    <div className="grille-champs">
                      <label className={`champ ${tente && !l.nom.trim() ? 'erreur' : ''}`}>
                        <span className="etiquette">Nom du lieu</span>
                        <input value={l.nom} onChange={(e) => maj({ nom: e.target.value })} maxLength={150} />
                      </label>
                      <label className={`champ ${tente && !l.nomCourt.trim() ? 'erreur' : ''}`}>
                        <span className="etiquette">
                          Nom court <small>Affiché sur la carte</small>
                        </span>
                        <input value={l.nomCourt} onChange={(e) => maj({ nomCourt: e.target.value })} maxLength={20} />
                      </label>
                      <label className={`champ pleine ${tente && !l.adresse.trim() ? 'erreur' : ''}`}>
                        <span className="etiquette">Adresse</span>
                        <input value={l.adresse} onChange={(e) => maj({ adresse: e.target.value })} />
                      </label>
                      <ChoixCategorie valeur={l.categorie} onChange={(categorie) => maj({ categorie })} erreur={tente && !l.categorie.fr.trim()} />
                      <label className="case case-recap">
                        <input type="checkbox" checked={l.accesLibre} onChange={(e) => maj({ accesLibre: e.target.checked })} />
                        Accès libre
                      </label>
                      <label className={`champ pleine ${tente && !l.description.fr.trim() ? 'erreur' : ''}`}>
                        <span className="etiquette">Présentation (français)</span>
                        <textarea rows={4} value={l.description.fr} onChange={(e) => maj({ description: { ...l.description, fr: e.target.value } })} />
                      </label>
                    </div>
                    <p className="aide-champ ligne-traductions">
                      <span>Traductions : {langues}/3 langues{langues < 3 ? ' (anglais et allemand conseillés)' : ''}.</span>
                      <button type="button" className="lien-panneau" onClick={() => setEtape(1)}>
                        Modifier les traductions
                      </button>
                    </p>
                  </fieldset>

                  <fieldset className={`bloc-recap ${tente && erreursAnim.dates ? 'erreur' : ''}`}>
                    <legend>
                      <Icone nom="calendrier" taille={16} /> Dates du spectacle
                    </legend>
                    {avecAnimation ? (
                      <div className="grille-champs">
                        <label className="champ">
                          <span className="etiquette">
                            Date et heure de sortie
                            <button type="button" className="lien-champ" onClick={() => majAnim({ debut: maintenantLocal() })} disabled={verrou}>
                              Maintenant
                            </button>
                          </span>
                          {/* Un champ incomplet (date sans heure) donne une valeur vide : la date précédente est gardée. */}
                          <input type="datetime-local" value={versLocal(anim.debut)} onChange={(e) => e.target.value && majAnim({ debut: `${e.target.value}:00` })} disabled={verrou} />
                          <span className="aide">
                            {new Date(anim.debut) <= new Date()
                              ? 'Diffusé dès la publication.'
                              : `Programmé : visible à partir du ${new Date(anim.debut).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.`}
                          </span>
                        </label>
                        <label className={`champ ${tente && erreursAnim.dates ? 'erreur' : ''}`}>
                          <span className="etiquette">
                            Fin <small>Vide = permanent</small>
                          </span>
                          <input type="datetime-local" value={versLocal(anim.fin)} onChange={(e) => majAnim({ fin: e.target.value ? `${e.target.value}:00` : undefined })} disabled={verrou} />
                          {tente && erreursAnim.dates && <span className="message-erreur">La fin doit être postérieure à la sortie.</span>}
                        </label>
                      </div>
                    ) : (
                      <div className="ligne-recap">
                        <div>
                          <strong>Aucune animation 3D</strong>
                          <small>Le lieu apparaîtra sur la carte, sans spectacle en réalité augmentée.</small>
                        </div>
                        <button type="button" className="btn btn-secondaire petit" onClick={() => setEtape(3)}>
                          <Icone nom="plus" taille={13} /> Ajouter une animation 3D
                        </button>
                      </div>
                    )}
                    {verrou && (
                      <p className="note-partage">
                        <Icone nom="cadenas" taille={14} /> Animation {anim.statut === 'SUSPENDUE' ? 'suspendue' : 'retirée'} par la modération.
                      </p>
                    )}
                  </fieldset>

                  {agent ? (
                    <fieldset className="bloc-recap">
                      <legend>
                        <Icone nom="carte" taille={16} /> Carte des visiteurs
                      </legend>
                      <label className="case">
                        <input type="checkbox" checked={l.actif} onChange={(e) => maj({ actif: e.target.checked })} />
                        Spectacle visible sur la carte des visiteurs
                      </label>
                      <small className="aide-champ">« Publier » rend le spectacle visible et active son animation ; « Enregistrer » garde les réglages sans rien montrer de plus.</small>
                    </fieldset>
                  ) : (
                    <fieldset className="bloc-recap">
                      <legend>
                        <Icone nom="bouclier" taille={16} /> Validation par la mairie
                      </legend>
                      <small className="aide-champ">
                        « Proposer à la mairie » enregistre le spectacle et l’envoie pour vérification. Il apparaîtra sur la carte des visiteurs une fois validé ; vous serez prévenu par mail.
                      </small>
                    </fieldset>
                  )}
                </div>

                {/* Seulement ce qui reste à faire (rien de plus quand tout est prêt). */}
                {(langues < 3 || !l.image || (avecAnimation && !!anim.sonId && !anim.transcription.fr.trim())) && (
                  <div className="bloc-etape">
                    <h3>À vérifier</h3>
                    <ul className="verifications">
                      {langues < 3 && controle(false, `Présentation traduite : ${langues}/3 langues`, true)}
                      {!l.image && controle(false, 'Aucune photo de fiche', true)}
                      {avecAnimation && !!anim.sonId && !anim.transcription.fr.trim() && controle(false, 'Transcription française du son manquante (atelier spectacle, section « Son et durée »)')}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>

          <div className="pied-editeur">
            {!creation && etape < ETAPES.length ? (
              // Modification : chaque page revient au récapitulatif (les changements sont enregistrés depuis celui-ci).
              <>
                <button type="button" className="btn btn-fantome" onClick={revenirAuRecap}>
                  <Icone nom="gauche" taille={15} /> Récapitulatif
                </button>
                <button type="button" className="btn btn-primaire" onClick={revenirAuRecap}>
                  <Icone nom="check" taille={15} /> Valider et revenir au récapitulatif
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-fantome" onClick={() => (etape === 1 || !creation ? navigate('/backoffice/lieux') : setEtape(etape - 1))}>
                {etape === 1 || !creation ? (
                  'Annuler'
                ) : (
                  <>
                    <Icone nom="gauche" taille={15} /> {ETAPES[etape - 2].titre}
                  </>
                )}
              </button>
            )}
            {!creation && etape < ETAPES.length ? null : etape < ETAPES.length ? (
              <button type="button" className="btn btn-primaire" onClick={() => void suivant()} disabled={!!envoi}>
                {envoi === 'enregistrement' ? <span className="spinner" /> : null}
                {etape === 2 && !l.id ? 'Créer le spectacle' : `Continuer : ${ETAPES[etape].titre}`} <Icone nom="droite" taille={15} />
              </button>
            ) : (
              <div className="actions-finales">
                <button type="button" className="btn btn-secondaire" onClick={() => void sauver()} disabled={!!envoi}>
                  Enregistrer
                </button>
                <button type="button" className="btn btn-primaire" onClick={() => void publier()} disabled={!!envoi || !ficheComplete || verrou}>
                  {envoi === 'enregistrement' ? <span className="spinner" /> : <Icone nom="check" taille={15} />}
                  {!agent ? (l.validation === 'PROPOSE' ? 'Enregistrer et reproposer' : 'Proposer à la mairie') : l.actif && (!avecAnimation || anim.statut === 'PUBLIEE') ? 'Enregistrer et garder publié' : 'Publier'}
                </button>
              </div>
            )}
          </div>
        </div>

        {!pleineLargeur && (
          <aside className="editeur-apercu">
            <div className="libelle-apercu">
              <strong>Fiche dans l’application</strong>
              <span className="pill pill-stone">{l.actif ? 'Sur la carte' : 'Masqué'}</span>
            </div>
            <article className="apercu-fiche-monument">
              <div className="image">{l.image ? <img src={l.image} alt="" /> : <Icone nom="pin" taille={34} />}</div>
              <div>
                <span className="eyebrow">{l.categorie.fr || 'Catégorie'}</span>
                <strong>{l.nom || 'Nom du lieu'}</strong>
                <small>
                  <Icone nom="pin" taille={12} /> {l.adresse || 'Adresse'}
                  {l.accesLibre ? ' · accès libre' : ''}
                </small>
                <p>{l.description.fr || 'La présentation du lieu apparaîtra ici.'}</p>
                {avecAnimation && (
                  <span className="pill pill-cyan">
                    <Icone nom="cube" taille={12} /> Animation 3D dans un rayon de {l.rayonM} m
                  </span>
                )}
              </div>
            </article>
          </aside>
        )}
      </div>
      <DialogueSuppression
        cible={suppression ? l.nom || 'ce spectacle' : null}
        description="Le lieu disparaîtra de la carte des visiteurs et des zones de proximité. Les animations qui y sont rattachées doivent d’abord être supprimées ou déplacées. La suppression reste inscrite au journal."
        onFermer={() => setSuppression(false)}
        onConfirmer={async () => {
          const r = await supprimerLieu(l.id)
          if (r.ok) navigate('/backoffice/lieux')
          return r
        }}
      />
      <DialogueMotif
        ouvert={refus}
        titre={`Refuser « ${l.nom} »`}
        description="Le partenaire reçoit le motif par mail ; il pourra corriger son spectacle puis le proposer de nouveau."
        libelleConfirmer="Refuser le spectacle"
        danger
        suggestions={['Position GPS imprécise : placez le spectacle au bon endroit.', 'Animation 3D inadaptée à l’espace public.', 'Présentation incomplète ou à corriger.']}
        onFermer={() => setRefus(false)}
        onConfirmer={(motif) => {
          setRefus(false)
          void decider('REFUSE', motif)
        }}
      />
      {toast.element}
    </>
  )
}


/**
 * Catégorie du lieu, choisie dans une liste fixe et déjà traduite (audit : « on s'attend à choisir parmi des
 * catégories existantes, pas à en créer une »). Une ancienne catégorie libre reste proposée telle quelle.
 */
function ChoixCategorie({ valeur, onChange, erreur }: { valeur: Texte3; onChange: (c: Texte3) => void; erreur?: boolean }) {
  const connue = CATEGORIES_LIEU.find((c) => c.fr === valeur.fr)
  return (
    <label className={`champ ${erreur ? 'erreur' : ''}`}>
      <span className="etiquette">
        Catégorie <small>Filtre de l’agenda</small>
      </span>
      <select
        value={valeur.fr}
        onChange={(e) => {
          const c = CATEGORIES_LIEU.find((x) => x.fr === e.target.value)
          onChange(c ? { ...c } : valeur)
        }}
      >
        <option value="">Choisir une catégorie…</option>
        {CATEGORIES_LIEU.map((c) => (
          <option key={c.fr} value={c.fr}>
            {c.fr}
          </option>
        ))}
        {valeur.fr && !connue && <option value={valeur.fr}>{valeur.fr} (ancienne catégorie)</option>}
      </select>
    </label>
  )
}
