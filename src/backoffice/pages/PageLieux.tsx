import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Icone } from '../../commun/Icone'
import { animationActive, enregistrerLieu, nomProprietaire, proposerLieu, supprimerLieu, useEtat, validerLieu } from '../../commun/store'
import type { Lieu, Texte3 } from '../../commun/types'
import { useSession } from '../session'
import { BadgeStatut, DialogueMotif, DialogueSuppression, EnTetePage, executer, Interrupteur, Onglets, Recherche, useToast, Vide } from '../ui'

type Filtre = 'tous' | 'a-valider' | 'ville' | 'partenaires'

/** État d'un spectacle proposé par un partenaire, lisible par tous. */
export function badgeValidation(l: Lieu) {
  if (!l.proprietaireId || l.validation === 'VALIDE') return <BadgeStatut statut={l.actif ? 'PUBLIEE' : 'BROUILLON'} libelle={l.actif ? 'Sur la carte' : 'Masqué'} />
  if (l.validation === 'PROPOSE') return <span className="pill pill-amber">En attente de validation</span>
  if (l.validation === 'REFUSE') return <span className="pill pill-wine">Refusé par la mairie</span>
  return <span className="pill pill-stone">Brouillon (non proposé)</span>
}

/**
 * Sous-menu Spectacles › Tous les spectacles. Un spectacle place une animation 3D en réalité augmentée
 * (à voir sur place, dans son rayon). Audit du 01/12 : un partenaire crée ses spectacles et les propose ;
 * un agent les valide (ils apparaissent sur la carte) ou les refuse avec un motif.
 */
export default function PageLieux() {
  const etat = useEtat()
  const session = useSession()
  const toast = useToast()
  const navigate = useNavigate()
  const agent = session.role === 'AGENT'
  const [texte, setTexte] = useState('')
  const aValider = etat.lieux.filter((l) => l.validation === 'PROPOSE')
  const [filtre, setFiltre] = useState<Filtre>(() => (agent && aValider.length ? 'a-valider' : 'tous'))
  const [aSupprimer, setASupprimer] = useState<Lieu | null>(null)
  const [aRefuser, setARefuser] = useState<Lieu | null>(null)
  // Un partenaire ne liste que ses propres spectacles (ceux de la mairie restent choisissables pour ses affiches).
  const visibles = agent ? etat.lieux : etat.lieux.filter((l) => l.proprietaireId === session.partenaireId)
  const lieux = visibles
    .filter((l) => (filtre === 'a-valider' ? l.validation === 'PROPOSE' : filtre === 'ville' ? !l.proprietaireId : filtre === 'partenaires' ? !!l.proprietaireId : true))
    .filter((l) => l.nom.toLowerCase().includes(texte.toLowerCase()))

  function resumeAnimations(lieuId: string) {
    const anims = etat.animations.filter((a) => a.type === 'LIEU' && a.lieuId === lieuId)
    if (!anims.length) return 'Aucune animation 3D'
    const actives = anims.filter((a) => animationActive(a)).length
    return `${anims.length} animation${anims.length > 1 ? 's' : ''} 3D · ${actives} visible${actives > 1 ? 's' : ''} en ce moment`
  }

  return (
    <>
      <EnTetePage
        titre={agent ? 'Tous les spectacles' : 'Mes spectacles'}
        description={
          agent
            ? 'Les lieux de la ville affichés sur la carte des visiteurs, et les spectacles proposés par les partenaires, à valider.'
            : 'Créez un spectacle (lieu, position GPS, animation 3D) puis proposez-le : la mairie le vérifie avant de l’afficher sur la carte des visiteurs.'
        }
        actions={
          <button type="button" className="btn btn-primaire" onClick={() => navigate('/backoffice/lieux/nouveau')}>
            <Icone nom="plus" taille={16} /> {agent ? 'Créer un spectacle' : 'Proposer un spectacle'}
          </button>
        }
      />
      <div className="bo-defilement">
        <p className="encart-aide">
          <Icone nom="info" taille={16} />
          {agent ? (
            <span>
              Un <strong>spectacle</strong> place une <strong>animation 3D</strong> sur un lieu : le visiteur la voit en réalité augmentée une fois sur place. Les spectacles des
              partenaires n’apparaissent sur la carte qu’après votre <strong>validation</strong>.
            </span>
          ) : (
            <span>
              Votre spectacle reste <strong>invisible</strong> tant que la mairie ne l’a pas validé. Toute modification d’un spectacle validé le renvoie en vérification.
            </span>
          )}
        </p>
        <div className="barre-outils">
          {agent ? (
            <Onglets
              valeur={filtre}
              onChange={setFiltre}
              options={[
                { id: 'tous', libelle: 'Tous', compte: etat.lieux.length },
                { id: 'a-valider', libelle: 'À valider', compte: aValider.length },
                { id: 'ville', libelle: 'De la mairie', compte: etat.lieux.filter((l) => !l.proprietaireId).length },
                { id: 'partenaires', libelle: 'Des partenaires', compte: etat.lieux.filter((l) => !!l.proprietaireId).length },
              ]}
            />
          ) : (
            <span className="compte-liste">
              {visibles.length} spectacle{visibles.length > 1 ? 's' : ''}
            </span>
          )}
          <Recherche valeur={texte} onChange={setTexte} />
        </div>

        {lieux.length === 0 ? (
          <Vide
            icone="pin"
            titre={filtre === 'a-valider' ? 'Aucun spectacle à valider' : 'Aucun spectacle'}
            texte={agent ? 'Créez un spectacle pour placer une animation 3D sur un lieu.' : 'Proposez un spectacle à la mairie : lieu, position GPS et animation 3D.'}
          />
        ) : (
          <div className="grille-lieux">
            {lieux.map((l) => {
              const proposeParPartenaire = !!l.proprietaireId
              return (
                <article key={l.id} className="carte-lieu">
                  <div className="image-lieu">{l.image ? <img src={l.image} alt="" /> : <Icone nom="pin" taille={34} />}</div>
                  <div className="corps-lieu">
                    <div className="titre-animation">
                      <div>
                        <h3>{l.nom}</h3>
                        <p>
                          {l.categorie.fr} · rayon {l.rayonM} m · {['fr', 'en', 'de'].filter((k) => l.description[k as keyof Texte3]).length}/3 langues
                        </p>
                        {/* Audit du 01/12 : un spectacle de partenaire est signalé comme tel. */}
                        {agent && proposeParPartenaire && (
                          <span className="pill pill-partenaire">
                            <Icone nom="utilisateurs" taille={12} /> Partenaire · {nomProprietaire(etat, l.proprietaireId!)}
                          </span>
                        )}
                      </div>
                      {agent && !proposeParPartenaire && (
                        <Interrupteur
                          actif={l.actif}
                          libelle={l.actif ? 'Masquer le spectacle de la carte' : 'Afficher le spectacle sur la carte'}
                          onChange={() => executer(toast, () => enregistrerLieu({ ...l, actif: !l.actif }), l.actif ? `${l.nomCourt} masqué de la carte` : `${l.nomCourt} visible sur la carte des visiteurs`)}
                        />
                      )}
                    </div>
                    {l.validation === 'REFUSE' && l.motifValidation && (
                      <p className="note-partage">
                        <Icone nom="alerte" taille={14} /> Motif du refus : {l.motifValidation}
                      </p>
                    )}
                    <button type="button" className="resume-animations" onClick={() => navigate(agent ? `/backoffice/lieux/animations?lieu=${l.id}` : `/backoffice/lieux/${l.id}`)}>
                      <Icone nom="cube" taille={16} />
                      <span>{resumeAnimations(l.id)}</span>
                      <Icone nom="droite" taille={15} />
                    </button>
                    {agent && l.validation === 'PROPOSE' && (
                      <div className="actions-ligne">
                        <button type="button" className="btn btn-primaire petit" onClick={() => void executer(toast, () => validerLieu(l.id, 'VALIDE'), `« ${l.nomCourt || l.nom} » validé : visible sur la carte, partenaire prévenu`)}>
                          <Icone nom="check" taille={13} /> Valider
                        </button>
                        <button type="button" className="btn btn-fantome petit" onClick={() => setARefuser(l)}>
                          Refuser
                        </button>
                        <button type="button" className="btn btn-texte petit" onClick={() => navigate(`/backoffice/lieux/${l.id}`)}>
                          <Icone nom="oeil" taille={13} /> Examiner
                        </button>
                      </div>
                    )}
                    {!agent && (l.validation === 'BROUILLON' || l.validation === 'REFUSE') && (
                      <button type="button" className="btn btn-secondaire petit btn-bloc" onClick={() => void executer(toast, () => proposerLieu(l.id), `« ${l.nomCourt || l.nom} » proposé à la mairie`)}>
                        <Icone nom="check" taille={13} /> Proposer à la mairie
                      </button>
                    )}
                    <div className="pied-carte">
                      {badgeValidation(l)}
                      {agent && proposeParPartenaire ? (
                        // Spectacle d'un partenaire : l'agent l'examine (lecture seule) ou le retire de la carte avec un
                        // motif ; il ne le modifie ni ne le supprime (audit du 01/12).
                        <span className="actions-carte">
                          {l.validation === 'VALIDE' && (
                            <button type="button" className="supprimer" onClick={() => setARefuser(l)} title="Retirer de la carte, avec un motif">
                              <Icone nom="oeilBarre" taille={13} /> Retirer
                            </button>
                          )}
                          {l.validation !== 'PROPOSE' && (
                            <button type="button" onClick={() => navigate(`/backoffice/lieux/${l.id}`)}>
                              <Icone nom="oeil" taille={13} /> Examiner
                            </button>
                          )}
                        </span>
                      ) : (
                        <span className="actions-carte">
                          <button type="button" className="supprimer" onClick={() => setASupprimer(l)} aria-label={`Supprimer ${l.nom}`} title="Supprimer le spectacle">
                            <Icone nom="poubelle" taille={14} />
                          </button>
                          <button type="button" onClick={() => navigate(`/backoffice/lieux/${l.id}`)}>
                            <Icone nom="crayon" taille={13} /> Modifier
                          </button>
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
        description="Le spectacle disparaîtra de la carte des visiteurs et des zones de proximité. Ses animations doivent d’abord être supprimées. La suppression reste inscrite au journal."
        onFermer={() => setASupprimer(null)}
        onConfirmer={async () => {
          const r = await supprimerLieu(aSupprimer!.id)
          if (r.ok) toast.afficher(`Spectacle « ${aSupprimer!.nomCourt || aSupprimer!.nom} » supprimé`)
          return r
        }}
      />
      <DialogueMotif
        ouvert={!!aRefuser}
        titre={aRefuser?.validation === 'VALIDE' ? `Retirer « ${aRefuser.nom} » de la carte` : `Refuser « ${aRefuser?.nom ?? ''} »`}
        description="Le partenaire reçoit le motif par mail ; il pourra corriger son spectacle puis le proposer de nouveau."
        libelleConfirmer={aRefuser?.validation === 'VALIDE' ? 'Retirer de la carte' : 'Refuser le spectacle'}
        danger
        suggestions={['Position GPS imprécise : placez le spectacle au bon endroit.', 'Animation 3D inadaptée à l’espace public.', 'Présentation incomplète ou à corriger.']}
        onFermer={() => setARefuser(null)}
        onConfirmer={(motif) => {
          if (aRefuser)
            void executer(
              toast,
              () => validerLieu(aRefuser.id, 'REFUSE', motif),
              `« ${aRefuser.nomCourt || aRefuser.nom} » ${aRefuser.validation === 'VALIDE' ? 'retiré de la carte' : 'refusé'} — partenaire prévenu par mail`,
            )
          setARefuser(null)
        }}
      />
      {toast.element}
    </>
  )
}
