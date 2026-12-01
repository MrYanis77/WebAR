import { useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Icone } from '../../commun/Icone'
import { alerteDatesSpectacle, alerteStatutAnimation, animationActive, nomProprietaire, publiable, reglePublication, spectacleDeReference, supprimerAffiche, useEtat } from '../../commun/store'
import { AfficheAvecQr, QR_DEFAUT } from '../../commun/AfficheQr'
import type { Affiche, Animation } from '../../commun/types'
import { peutCreer, useSession } from '../session'
import { BadgeStatut, DialogueSuppression, EnTetePage, formaterDate, Onglets, Recherche, useToast, Vide } from '../ui'

/** Miniature : le fichier importé (servi par l'API) et le QR code à sa place. */
function Miniature({ affiche }: { affiche: Affiche }) {
  const image = affiche.image?.url
  const ratio = affiche.image ? affiche.image.largeur / affiche.image.hauteur : 297 / 420
  return <AfficheAvecQr image={image} ratio={ratio} code={affiche.codeQr} qr={affiche.qr ?? QR_DEFAUT} nom={affiche.nom} className="miniature" />
}

/**
 * Problème d'une affiche, en quelques mots, et la page qui le règle (audit du 01/12 : le lien menait à
 * l'atelier affiche, sans rapport avec un problème de dates). Statut de l'animation : récapitulatif, où
 * « Activer l'animation » la réactive ; animation suspendue : atelier, pour en choisir une autre ; dates
 * du spectacle : page des textes et dates, où l'affiche reprend les dates du spectacle.
 */
function problemeAffiche(anim: Animation | undefined, a: Affiche, spectacle: Animation | undefined): { resume: string; detail: string; etape: number } | null {
  const statut = a.statut === 'BROUILLON' && anim?.statut === 'BROUILLON' ? null : alerteStatutAnimation(anim)
  if (statut && anim) {
    const suspendue = anim.statut === 'SUSPENDUE' || anim.statut === 'RETIREE'
    return { resume: suspendue ? `Animation ${anim.statut === 'SUSPENDUE' ? 'suspendue' : 'retirée'}` : 'Animation désactivée', detail: statut, etape: suspendue ? 3 : 5 }
  }
  const dates = alerteDatesSpectacle(spectacle, a)
  if (dates && spectacle) return { resume: spectacle.fin && new Date(spectacle.fin) < new Date(a.fin) ? 'Spectacle fini avant l’affiche' : 'Spectacle pas encore commencé', detail: dates, etape: 2 }
  return null
}

export default function PageAffiches() {
  const etat = useEtat()
  const session = useSession()
  const navigate = useNavigate()
  const agent = session.role === 'AGENT'
  const [filtre, setFiltre] = useState<'toutes' | 'publiees' | 'bloquees' | 'archivees'>('toutes')
  const [texte, setTexte] = useState('')
  const [aSupprimer, setASupprimer] = useState<Affiche | null>(null)
  const toast = useToast()
  // Anciens liens « ?vue=zones » : les zones ont désormais leurs propres pages (sous-menu Affiches).
  const [params] = useSearchParams()
  const ancienneVue = params.get('vue')

  const visibles = etat.affiches.filter((a) => agent || a.proprietaireId === session.partenaireId)
  const animationDe = (a: Affiche) => etat.animations.find((x) => x.id === a.animationAfficheId)
  // « Diffusée » : publiée, 4 conditions réunies et son animation montrée en ce moment (comme l'API publique).
  const categorie = (a: (typeof visibles)[number]) => {
    if (a.statut === 'SUSPENDUE' || a.statut === 'RETIREE' || new Date(a.fin) < new Date()) return 'archivees'
    const anim = animationDe(a)
    const enCours = new Date(a.debut) <= new Date()
    return a.statut === 'PUBLIEE' && enCours && publiable(reglePublication(etat, a)) && !!anim && animationActive(anim) ? 'publiees' : 'bloquees'
  }
  const liste = visibles.filter((a) => filtre === 'toutes' || categorie(a) === filtre).filter((a) => a.nom.toLowerCase().includes(texte.toLowerCase()))

  if (agent && (ancienneVue === 'zones' || ancienneVue === 'attributions')) return <Navigate to={`/backoffice/affiches/${ancienneVue}`} replace />

  return (
    <>
      <EnTetePage
        titre={agent ? 'Toutes les affiches' : 'Mes affiches'}
        description="Chaque affiche reçoit un QR code unique : le visiteur le scanne pour voir l’animation 3D qui sort de l’affiche. Une affiche est collée dans une zone d’affichage attribuée par la mairie."
        actions={
          // Bouton le plus utilisé par les testeurs pour démarrer : agrandi.
          <button type="button" className="btn btn-primaire btn-grand" onClick={() => navigate('/backoffice/affiches/nouvelle')} disabled={!peutCreer(etat, session)}>
            <Icone nom="plus" taille={19} />
            Créer une affiche
          </button>
        }
      />
      <div className="bo-defilement">
        <div className="barre-outils">
          <Onglets
            valeur={filtre}
            onChange={setFiltre}
            options={[
              { id: 'toutes', libelle: 'Toutes', compte: visibles.length },
              { id: 'publiees', libelle: 'Diffusées', compte: visibles.filter((a) => categorie(a) === 'publiees').length },
              { id: 'bloquees', libelle: 'À compléter ou à venir', compte: visibles.filter((a) => categorie(a) === 'bloquees').length },
              { id: 'archivees', libelle: 'Archivées', compte: visibles.filter((a) => categorie(a) === 'archivees').length },
            ]}
          />
          <Recherche valeur={texte} onChange={setTexte} />
        </div>
        {liste.length === 0 ? (
          <Vide icone="affiche" titre="Aucune affiche" texte="Importez le fichier de votre première affiche." />
        ) : (
          <div className="grille-affiches">
            {liste.map((a) => {
              const c = reglePublication(etat, a)
              const n = Object.values(c).filter(Boolean).length
              // Affiche en brouillon dont l'animation est aussi en brouillon : elles seront activées
              // ensemble à la publication, rien à vérifier (l'alerte inquiétait sans raison).
              const anim = animationDe(a)
              const probleme = problemeAffiche(anim, a, spectacleDeReference(a, etat.animations))
              /** Affiche d'un partenaire vue par un agent : consultée, jamais modifiée ni supprimée (audit du 01/12). */
              const partenaire = agent && a.proprietaireId !== 'ville'
              return (
                <article key={a.id} className="carte-affiche">
                  <button type="button" className="miniature-affiche" onClick={() => navigate(`/backoffice/affiches/${a.id}`)} aria-label={`Ouvrir ${a.nom}`}>
                    <Miniature affiche={a} />
                  </button>
                  <div className="infos-affiche">
                    <div className="ligne-badges">
                      <BadgeStatut statut={a.statut} />
                      <span className={`pill ${publiable(c) ? 'pill-green' : 'pill-amber'}`} title="Conditions de publication">
                        {n}/4 conditions
                      </span>
                      {partenaire && (
                        <span className="pill pill-partenaire" title={`Affiche proposée par ${nomProprietaire(etat, a.proprietaireId)}`}>
                          <Icone nom="utilisateurs" taille={12} /> Partenaire
                        </span>
                      )}
                    </div>
                    {/* Le problème est nommé en entier (le texte ne déborde plus) et le bouton « Corriger » ouvre
                        la page qui le règle, avec l'explication (audit du 01/12). */}
                    {probleme &&
                      (partenaire ? (
                        <p className="probleme-affiche" title={probleme.detail}>
                          <Icone nom="alerte" taille={14} />
                          <span>{probleme.resume}</span>
                        </p>
                      ) : (
                        <Link to={`/backoffice/affiches/${a.id}`} state={{ etape: probleme.etape, probleme: probleme.detail }} className="probleme-affiche" title={probleme.detail}>
                          <Icone nom="alerte" taille={14} />
                          <span>{probleme.resume}</span>
                          <strong>
                            Corriger <Icone nom="droite" taille={13} />
                          </strong>
                        </Link>
                      ))}
                    <h3>{a.nom}</h3>
                    <p>{agent ? nomProprietaire(etat, a.proprietaireId) : a.accroche}</p>
                    <dl>
                      <div>
                        <dt>Zone</dt>
                        <dd>{etat.zones.find((z) => z.id === a.zoneId)?.nom ?? (a.zoneProposeeId ? 'Proposée, en attente' : 'Non attribuée')}</dd>
                      </div>
                      <div>
                        <dt>Période</dt>
                        <dd>
                          {formaterDate(a.debut, { day: '2-digit', month: 'short' })} → {formaterDate(a.fin, { day: '2-digit', month: 'short', year: 'numeric' })}
                        </dd>
                      </div>
                      <div>
                        <dt>Scans</dt>
                        <dd>{a.scans.toLocaleString('fr-FR')}</dd>
                      </div>
                    </dl>
                    <div className="actions-affiche">
                      <Link to={`/backoffice/affiches/${a.id}/voir`} className="lien-panneau" title="Affiche en plein écran, QR code à scanner avec un téléphone">
                        <Icone nom="qr" taille={14} /> Voir l’affiche
                      </Link>
                      {partenaire ? (
                        <Link to={`/backoffice/affiches/${a.id}`} className="lien-panneau">
                          <Icone nom="oeil" taille={13} /> Examiner
                        </Link>
                      ) : (
                        <span className="actions-carte">
                          <button type="button" className="supprimer" onClick={() => setASupprimer(a)} aria-label={`Supprimer ${a.nom}`} title="Supprimer">
                            <Icone nom="poubelle" taille={14} />
                          </button>
                          <Link to={`/backoffice/affiches/${a.id}`} className="lien-panneau">
                            <Icone nom="crayon" taille={13} /> Modifier
                          </Link>
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
      <DialogueSuppression
        cible={aSupprimer?.nom ?? null}
        description="Son QR code ne mènera plus à l’animation (le visiteur verra « QR code inconnu »). Pensez à retirer l’affiche imprimée. La suppression reste inscrite au journal."
        onFermer={() => setASupprimer(null)}
        onConfirmer={async () => {
          const r = await supprimerAffiche(aSupprimer!.id)
          if (r.ok) {
            toast.afficher(`Affiche « ${aSupprimer!.nom} » supprimée`)
          }
          return r
        }}
      />
      {toast.element}
    </>
  )
}
