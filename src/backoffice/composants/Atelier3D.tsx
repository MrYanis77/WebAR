// Ateliers 3D de la page « Fichiers 3D & sons » : deux espaces de travail, comme les onglets de Blender.
//  · Atelier affiche : l'animation qui sort d'une affiche (modèles affiche).
//  · Atelier spectacle : l'animation placée sur le lieu d'un spectacle (modèles spectacle, mairie).
// Un modèle appartient à un seul atelier : chaque atelier ne propose que ses modèles (boutons « Modèle
// affiche » / « Modèle spectacle » dans Fichiers). La rotation et le rendu sont des réglages du modèle
// (toutes ses animations) ; la position et la taille appartiennent à chaque animation. « Enregistrer »
// enregistre les deux.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icone } from '../../commun/Icone'
import { messageErreur } from '../../commun/api'
import { enregistrerAnimation, useEtat } from '../../commun/store'
import type { Animation, Fichier } from '../../commun/types'
import { useSession } from '../session'
import { maintenantLocal } from '../ui'
import { LIBELLES_ATELIER, type Usage } from './atelier/ateliers'
import { useReglagesModele } from './atelier/OutilsAtelier'

const AtelierAffiche = lazy(() => import('./atelier/AtelierAffiche'))
const AtelierMonument = lazy(() => import('./atelier/AtelierMonument'))

const MESSAGE_ABANDON = 'Des réglages ne sont pas enregistrés. Les abandonner ?'

export default function Atelier3D({ atelier: atelierInitial, fichierId, onFermer }: { atelier: Usage; fichierId?: string; onFermer: () => void }) {
  const etat = useEtat()
  const session = useSession()
  const agent = session.role === 'AGENT'
  // Les modèles spectacle sont réservés à la mairie : un partenaire n'a que l'atelier affiche.
  const [atelier, setAtelier] = useState<Usage>(agent ? atelierInitial : 'AFFICHE')
  const [choisis, setChoisis] = useState<Partial<Record<Usage, string>>>(() => (fichierId ? { [atelierInitial]: fichierId } : {}))
  const [modifie, setModifie] = useState(false)

  /** Modèles de l'atelier : contrôle automatique terminé et réussi, accessibles au compte. */
  const modeles = useMemo(
    () =>
      etat.fichiers.filter(
        (f) =>
          f.type === 'MODELE_3D' &&
          f.usage === atelier &&
          f.statutControle !== 'REFUSE' &&
          (f.controleTermine || f.statutControle === 'CONFORME') &&
          (agent || f.proprietaireId === session.partenaireId),
      ),
    [etat.fichiers, atelier, agent, session.partenaireId],
  )
  const fichier = modeles.find((f) => f.id === choisis[atelier]) ?? modeles[0]

  const abandonPossible = useCallback(() => !modifie || window.confirm(MESSAGE_ABANDON), [modifie])
  const fermer = useCallback(() => {
    if (abandonPossible()) onFermer()
  }, [abandonPossible, onFermer])

  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && fermer()
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [fermer])

  // Barre du haut : les deux ateliers (espaces de travail) et le modèle travaillé.
  const barre = (
    <>
      <h2 className="titre-atelier-3d">
        <Icone nom="cube" taille={18} /> Atelier 3D
      </h2>
      <div className="espaces-atelier" role="tablist" aria-label="Choisir l’atelier">
        {(['AFFICHE', 'LIEU'] as const).map((u) => (
          <button
            key={u}
            type="button"
            role="tab"
            aria-selected={atelier === u}
            className={atelier === u ? 'actif' : ''}
            disabled={u === 'LIEU' && !agent}
            title={u === 'LIEU' && !agent ? 'Réservé à la mairie' : undefined}
            onClick={() => {
              if (u === atelier || !abandonPossible()) return
              setAtelier(u)
              setModifie(false)
            }}
          >
            <Icone nom={LIBELLES_ATELIER[u].icone} taille={15} /> {LIBELLES_ATELIER[u].atelier}
          </button>
        ))}
      </div>
      <label className="choix-modele-atelier">
        <span>{LIBELLES_ATELIER[atelier].modele}</span>
        <select
          value={fichier?.id ?? ''}
          disabled={!modeles.length}
          onChange={(e) => {
            if (!abandonPossible()) return
            setChoisis((c) => ({ ...c, [atelier]: e.target.value }))
            setModifie(false)
          }}
        >
          {!modeles.length && <option value="">Aucun modèle</option>}
          {modeles.map((f) => (
            <option key={f.id} value={f.id}>
              {f.nomOriginal}
              {f.dossier ? ` — ${f.dossier}` : ''}
            </option>
          ))}
        </select>
      </label>
    </>
  )

  return createPortal(
    <div className="atelier-3d atelier-blender" role="dialog" aria-modal="true" aria-label={`${LIBELLES_ATELIER[atelier].atelier}${fichier ? ` — ${fichier.nomOriginal}` : ''}`}>
      {fichier ? (
        <EspaceAtelier key={`${atelier}-${fichier.id}`} atelier={atelier} fichier={fichier} barre={barre} onFermer={fermer} onModifie={setModifie} />
      ) : (
        <>
          <header className="atelier-tete">
            {barre}
            <div className="atelier-actions">
              <button type="button" className="bo-icone" onClick={onFermer} aria-label="Fermer l’atelier">
                <Icone nom="fermer" taille={18} />
              </button>
            </div>
          </header>
          <div className="atelier-vide">
            <Icone nom={LIBELLES_ATELIER[atelier].icone} taille={30} />
            <strong>Aucun {LIBELLES_ATELIER[atelier].modele.toLowerCase()}</strong>
            <p>
              Importez un modèle 3D (GLB) dans « Fichiers 3D & sons », puis choisissez « {LIBELLES_ATELIER[atelier].modele} » dans sa fiche : il apparaîtra
              dans cet atelier une fois le contrôle automatique réussi.
            </p>
            <button type="button" className="btn btn-primaire" onClick={onFermer}>
              Retour aux fichiers
            </button>
          </div>
        </>
      )}
    </div>,
    document.body,
  )
}

/** Un atelier ouvert sur un modèle : ses animations (ou un aperçu) dans l'atelier affiche ou spectacle. */
function EspaceAtelier({
  atelier,
  fichier,
  barre,
  onFermer,
  onModifie,
}: {
  atelier: Usage
  fichier: Fichier
  barre: ReactNode
  onFermer: () => void
  onModifie: (modifie: boolean) => void
}) {
  const etat = useEtat()
  const session = useSession()
  const agent = session.role === 'AGENT'
  const modele = useReglagesModele(fichier)
  const [envoi, setEnvoi] = useState(false)
  const [retour, setRetour] = useState<{ ok: boolean; texte: string } | null>(null)

  // ------------------------------------------------------------ animations de cet atelier qui utilisent le modèle
  const animations = useMemo(
    () => etat.animations.filter((x) => x.modeleId === fichier.id && x.type === atelier && (atelier === 'AFFICHE' || etat.lieux.some((l) => l.id === x.lieuId))),
    [etat.animations, etat.lieux, fichier.id, atelier],
  )
  const modifiable = (x: Animation) => (agent || x.proprietaireId === session.partenaireId) && x.statut !== 'SUSPENDUE' && x.statut !== 'RETIREE'
  /** Placements modifiés dans l'atelier, par animation (enregistrés avec « Enregistrer »). */
  const [brouillons, setBrouillons] = useState<Record<string, Animation>>({})
  const version = (x: Animation) => brouillons[x.id] ?? x
  /** Animation fictive pour l'aperçu quand aucune animation n'est choisie (rien n'est enregistré). */
  const apercuVide = (lieuId?: string): Animation => ({
    id: '',
    proprietaireId: '',
    titre: 'Aperçu',
    type: atelier,
    lieuId,
    modeleId: fichier.id,
    declencheur: atelier === 'AFFICHE' ? 'AFFICHE' : 'MONUMENT',
    dureeS: 15,
    debut: maintenantLocal(),
    statut: 'BROUILLON',
    transcription: { fr: '', en: '', de: '' },
    lancements: 0,
    modifieLe: maintenantLocal(),
  })

  // Choix : une animation qui utilise le modèle, ou un aperçu (sur une affiche, ou sur le lieu d'un spectacle).
  const [cle, setCle] = useState(() => animations[0]?.id ?? (atelier === 'LIEU' && etat.lieux[0] ? `lieu:${etat.lieux[0].id}` : ''))
  const anim = animations.find((x) => x.id === cle)
  const lieuApercu = cle.startsWith('lieu:') ? cle.slice(5) : undefined
  const [apercus, setApercus] = useState<Record<string, Animation>>({})
  const cleApercu = lieuApercu ?? 'affiche'
  const courant = anim ? version(anim) : (apercus[cleApercu] ?? apercuVide(lieuApercu))
  const lieu = etat.lieux.find((l) => l.id === courant.lieuId)

  /** Modifie l'animation montrée (brouillon) ; sans animation, l'aperçu seulement. */
  function majAnimation(p: Partial<Animation>) {
    if (!anim) {
      setApercus((m) => ({ ...m, [cleApercu]: { ...(m[cleApercu] ?? apercuVide(lieuApercu)), ...p } }))
      return
    }
    if (!modifiable(anim)) return
    setBrouillons((b) => ({ ...b, [anim.id]: { ...version(anim), ...p } }))
  }

  const nbModifiees = Object.keys(brouillons).length
  const modifie = modele.modifie || nbModifiees > 0
  useEffect(() => onModifie(modifie), [modifie, onModifie])
  const modeleVerrouille = !agent && fichier.proprietaireId !== session.partenaireId

  async function enregistrer() {
    setEnvoi(true)
    setRetour(null)
    try {
      if (!modeleVerrouille) await modele.enregistrer()
      for (const b of Object.values(brouillons)) await enregistrerAnimation(b, false)
      setBrouillons({})
      setRetour({ ok: true, texte: `Enregistré${nbModifiees ? ` : réglages du modèle et ${nbModifiees} animation${nbModifiees > 1 ? 's' : ''}` : ' : les réglages du modèle valent pour toutes ses animations'}.` })
    } catch (e) {
      setRetour({ ok: false, texte: messageErreur(e) })
    } finally {
      setEnvoi(false)
    }
  }

  const libelleAnim = (x: Animation) => {
    const l = etat.lieux.find((y) => y.id === x.lieuId)
    return `${x.titre}${x.type === 'LIEU' ? ` — ${l?.nomCourt ?? 'spectacle'}` : ''}${brouillons[x.id] ? ' (modifiée)' : ''}${modifiable(x) ? '' : ' (lecture seule)'}`
  }
  const note = !anim ? (
    <p className="note-partage">
      <Icone nom="info" taille={14} /> Aperçu seulement : la position et la taille ne sont pas enregistrées. Rotation et rendu valent pour tout le modèle.
    </p>
  ) : !modifiable(anim) ? (
    <p className="note-partage">
      <Icone nom="cadenas" taille={14} /> Animation d’un autre compte ou suspendue : position et taille en lecture seule.
    </p>
  ) : (
    <p className="note-partage">
      <Icone nom="info" taille={14} /> La position et la taille sont celles de cette animation ; rotation et rendu valent pour tout le modèle.
    </p>
  )

  const choix = (
    <div className="choix-animation">
      <label className="champ">
        <span className="etiquette">{atelier === 'AFFICHE' ? 'Animation réglée' : 'Animation ou lieu'}</span>
        <select value={cle} onChange={(e) => setCle(e.target.value)}>
          {animations.length > 0 && (
            <optgroup label="Animations qui utilisent ce modèle">
              {animations.map((x) => (
                <option key={x.id} value={x.id}>
                  {libelleAnim(x)}
                </option>
              ))}
            </optgroup>
          )}
          {atelier === 'AFFICHE' ? (
            <option value="">Aperçu sans animation</option>
          ) : (
            <optgroup label="Aperçu sur le lieu d’un spectacle">
              {etat.lieux.map((l) => (
                <option key={l.id} value={`lieu:${l.id}`}>
                  {l.nom}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {note}
    </div>
  )

  return (
    <>
      <header className="atelier-tete">
        {barre}
        <div className="atelier-actions">
          {retour && (
            <span className={`retour-atelier ${retour.ok ? 'ok' : 'ko'}`} role={retour.ok ? 'status' : 'alert'}>
              <Icone nom={retour.ok ? 'check' : 'alerte'} taille={14} /> {retour.texte}
            </span>
          )}
          <button
            type="button"
            className="btn btn-fantome"
            onClick={() => {
              modele.annuler()
              setBrouillons({})
            }}
            disabled={!modifie || envoi}
          >
            Annuler les modifications
          </button>
          <button type="button" className="btn btn-primaire" disabled={!modifie || envoi} onClick={() => void enregistrer()}>
            {envoi ? <span className="spinner" /> : <Icone nom="check" taille={15} />} Enregistrer
          </button>
          <button type="button" className="bo-icone" onClick={onFermer} aria-label="Fermer l’atelier">
            <Icone nom="fermer" taille={18} />
          </button>
        </div>
      </header>

      <div className="atelier-corps-modal">
        <Suspense
          fallback={
            <div className="atelier-chargement">
              <span className="spinner" /> Chargement…
            </div>
          }
        >
          {atelier === 'AFFICHE' ? (
            <AtelierAffiche
              key={courant.id || 'apercu'}
              animation={courant}
              onAnimation={majAnimation}
              reglages3d={modele.reglages}
              onReglages3d={modele.setReglages}
              choixModele={false}
              desactive={!!anim && !modifiable(anim)}
              entete={choix}
            />
          ) : lieu ? (
            <AtelierMonument
              key={courant.id || cle}
              animation={courant}
              onAnimation={majAnimation}
              reglages3d={modele.reglages}
              onReglages3d={modele.setReglages}
              lieu={lieu}
              choixModele={false}
              desactive={!!anim && !modifiable(anim)}
              entete={choix}
            />
          ) : (
            <div className="atelier-chargement">Aucun spectacle enregistré : créez d’abord un spectacle.</div>
          )}
        </Suspense>
      </div>
    </>
  )
}
