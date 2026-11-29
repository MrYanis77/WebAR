// Interface des deux ateliers 3D (atelier affiche, atelier spectacle), inspirée de Blender et modulable
// (retours « Problème.docx », novembre 2026) :
//  · barre du haut : le nom de l'atelier et les bascules des zones (outils, propriétés) ;
//  · étagère d'outils verticale sur la vue : Déplacer (G), Tourner (R), Taille (S), comme dans Blender ;
//  · panneau « Propriétés » à droite, redimensionnable, fait de sections repliables (leur état est gardé) ;
//  · barre d'état en bas : les raccourcis du moment.
// N masque ou montre les propriétés, T l'étagère d'outils. Tout reste sur un seul écran : plus de parcours
// en étapes imbriqué dans la création d'affiche (retours précédents : « pas clair », « écran chargé »).
import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Icone, type NomIcone } from '../../../commun/Icone'
import { messageErreur } from '../../../commun/api'
import { attendreControle, useEtat, validerFichier } from '../../../commun/store'
import type { Animation, Fichier, Reglages3D } from '../../../commun/types'
import { LIBELLES_ATELIER, type Usage } from './ateliers'
import { ChoixModele, Curseur, normaliserAngle, OUTILS, OUTILS_VUE, SectionFichier, SectionRendu, type Outil } from './OutilsAtelier'

const StudioAssemblage = lazy(() => import('../StudioAssemblage'))

/** Disposition mémorisée dans ce navigateur (confort de l'utilisateur, rien d'autre). */
// Nouvelle clé : la largeur gardée de l'ancien panneau (trop étroit, retours) n'est pas reprise.
const CLE_LARGEUR = 'webar-atelier-largeur-proprietes'
const CLE_DISPOSITION = 'webar-atelier-disposition'
const PANNEAU_DEFAUT = 460
const PANNEAU_MIN = 360
/** La carte (ou la vue 3D) garde toujours au moins cette largeur. */
const VUE_MIN = 360
const PAS_CLAVIER = 24
/** Raccourcis des outils, comme dans Blender (G : grab, R : rotate, S : scale). */
const RACCOURCIS: Record<string, Outil> = { g: 'position', r: 'rotation', s: 'taille' }
const TOUCHE_OUTIL: Partial<Record<Outil, string>> = { position: 'G', rotation: 'R', taille: 'S' }

interface Disposition {
  panneau: boolean
  outils: boolean
  /** Sections repliées du panneau des propriétés, par identifiant. */
  replies: string[]
}

function lireStockage<T>(cle: string, defaut: T): T {
  try {
    const v = localStorage.getItem(cle)
    return v === null ? defaut : (JSON.parse(v) as T)
  } catch {
    return defaut
  }
}
function ecrireStockage(cle: string, valeur: unknown) {
  try {
    localStorage.setItem(cle, JSON.stringify(valeur))
  } catch {
    /* navigation privée : la disposition n'est simplement pas gardée */
  }
}
function lireLargeur() {
  const v = Number(lireStockage<number>(CLE_LARGEUR, PANNEAU_DEFAUT))
  return v >= PANNEAU_MIN ? v : PANNEAU_DEFAUT
}
const DISPOSITION_DEFAUT: Disposition = { panneau: true, outils: true, replies: [] }
function lireDisposition(): Disposition {
  const d = lireStockage<Partial<Disposition>>(CLE_DISPOSITION, DISPOSITION_DEFAUT)
  return { ...DISPOSITION_DEFAUT, ...d, replies: Array.isArray(d.replies) ? d.replies : [] }
}

/** Une touche frappée dans un champ ne déclenche pas de raccourci. */
function saisieEnCours(e: globalThis.KeyboardEvent) {
  const cible = e.target as HTMLElement | null
  return !!cible && (cible.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(cible.tagName))
}

/**
 * Atelier sur toute la largeur de la page. La vue (carte du spectacle ou vue 3D de l'affiche) et son
 * étagère d'outils à gauche, le panneau des propriétés à droite, séparés par une poignée : on la glisse
 * (ou flèches du clavier) pour élargir ou rétrécir la vue ; double-clic : largeur d'origine.
 */
export function StudioRedimensionnable({
  compact,
  vue,
  children,
  atelier,
  outils,
  barre,
  aideVue,
}: {
  compact?: boolean
  vue: ReactNode
  children: ReactNode
  /** Atelier affiche ou atelier spectacle : nommé dans la barre du haut. */
  atelier: Usage
  /** Outils qui ont des poignées dans la vue : étagère verticale et raccourcis G, R, S. */
  outils?: { outil: Outil; onOutil: (o: Outil) => void; desactive?: boolean; chargement?: boolean }
  /** Contenu ajouté à la barre du haut (choix de l'animation, du modèle…). */
  barre?: ReactNode
  /** Rappel des gestes de la vue, dans la barre d'état. */
  aideVue?: string
}) {
  const conteneur = useRef<HTMLDivElement>(null)
  const [largeur, setLargeur] = useState(lireLargeur)
  const [glisse, setGlisse] = useState(false)
  const [disposition, setDisposition] = useState(lireDisposition)
  /** Largeur totale du studio (pour annoncer la part de la vue aux lecteurs d'écran). */
  const [total, setTotal] = useState<number | null>(null)
  useEffect(() => {
    const el = conteneur.current
    if (!el) return
    const observateur = new ResizeObserver(() => setTotal(el.clientWidth))
    observateur.observe(el)
    return () => observateur.disconnect()
  }, [])

  const changerDisposition = (p: Partial<Disposition>) =>
    setDisposition((d) => {
      const n = { ...d, ...p }
      ecrireStockage(CLE_DISPOSITION, n)
      return n
    })
  const basculer = (cle: 'panneau' | 'outils') => setDisposition((d) => {
    const n = { ...d, [cle]: !d[cle] }
    ecrireStockage(CLE_DISPOSITION, n)
    return n
  })

  // Raccourcis clavier façon Blender. La fonction lue est toujours la dernière reçue.
  const outilsRef = useRef(outils)
  outilsRef.current = outils
  useEffect(() => {
    const f = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || saisieEnCours(e)) return
      const touche = e.key.toLowerCase()
      if (touche === 'n') basculer('panneau')
      else if (touche === 't') basculer('outils')
      else {
        const o = RACCOURCIS[touche]
        const courant = outilsRef.current
        if (!o || !courant || courant.desactive) return
        courant.onOutil(o)
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const borner = (v: number) => {
    const total = conteneur.current?.clientWidth ?? 1400
    return Math.round(Math.min(Math.max(v, PANNEAU_MIN), Math.max(PANNEAU_MIN, total - VUE_MIN)))
  }
  const appliquer = (v: number) => {
    const b = borner(v)
    setLargeur(b)
    ecrireStockage(CLE_LARGEUR, b)
  }

  function debutGlisser(e: PointerEvent<HTMLDivElement>) {
    const el = conteneur.current
    if (!el || e.button !== 0) return
    e.preventDefault()
    const poignee = e.currentTarget
    poignee.setPointerCapture(e.pointerId)
    const droite = el.getBoundingClientRect().right
    let derniere = largeur
    setGlisse(true)
    const bouger = (ev: globalThis.PointerEvent) => {
      derniere = borner(droite - ev.clientX)
      setLargeur(derniere)
    }
    const fin = () => {
      poignee.removeEventListener('pointermove', bouger)
      poignee.removeEventListener('pointerup', fin)
      poignee.removeEventListener('pointercancel', fin)
      setGlisse(false)
      ecrireStockage(CLE_LARGEUR, derniere)
    }
    poignee.addEventListener('pointermove', bouger)
    poignee.addEventListener('pointerup', fin)
    poignee.addEventListener('pointercancel', fin)
  }

  function clavier(e: KeyboardEvent<HTMLDivElement>) {
    // Flèche gauche : la vue rétrécit (le panneau s'élargit) ; flèche droite : la vue s'élargit.
    if (e.key === 'ArrowLeft') appliquer(largeur + PAS_CLAVIER)
    else if (e.key === 'ArrowRight') appliquer(largeur - PAS_CLAVIER)
    else if (e.key === 'Home') appliquer(Number.POSITIVE_INFINITY)
    else if (e.key === 'End') appliquer(PANNEAU_MIN)
    else return
    e.preventDefault()
  }

  const panneau = disposition.panneau || !!compact
  const partVue = total ? Math.round(((total - Math.min(largeur, total - VUE_MIN)) / total) * 100) : undefined
  const nom = LIBELLES_ATELIER[atelier]
  return (
    <ContexteReplis.Provider value={{ replies: disposition.replies, basculer: (id) => changerDisposition({ replies: disposition.replies.includes(id) ? disposition.replies.filter((x) => x !== id) : [...disposition.replies, id] }) }}>
      <div
        ref={conteneur}
        className={`atelier-integre studio studio-blender ${compact ? 'pile' : ''} ${glisse ? 'redimension' : ''} ${panneau ? '' : 'sans-panneau'}`}
        style={{ '--largeur-panneau': `${largeur}px` } as CSSProperties}
      >
        <header className="barre-studio">
          <span className={`nom-atelier ${atelier === 'LIEU' ? 'spectacle' : 'affiche'}`}>
            <Icone nom={nom.icone} taille={15} /> {nom.atelier}
          </span>
          {barre}
          <span className="espace-barre" />
          {!compact && (
            <div className="bascules-studio" role="group" aria-label="Zones de l’atelier">
              {outils && (
                <button type="button" aria-pressed={disposition.outils} onClick={() => basculer('outils')} title="Montrer ou masquer la barre d’outils (T)">
                  <Icone nom="grille" taille={14} /> Outils <kbd>T</kbd>
                </button>
              )}
              <button type="button" aria-pressed={disposition.panneau} onClick={() => basculer('panneau')} title="Montrer ou masquer le panneau des propriétés (N)">
                <Icone nom="reglages" taille={14} /> Propriétés <kbd>N</kbd>
              </button>
            </div>
          )}
        </header>

        <div className="atelier-integre-vue">
          {vue}
          {outils && (disposition.outils || compact) && <EtagereOutils {...outils} />}
        </div>

        {panneau && (
          <>
            <div
              className="poignee-studio"
              role="separator"
              aria-orientation="vertical"
              aria-label="Largeur de la vue"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={partVue}
              aria-valuetext={partVue !== undefined ? `Vue sur ${partVue} % de la largeur` : undefined}
              tabIndex={0}
              title="Glissez pour changer la largeur de la vue · double-clic : largeur d’origine"
              onPointerDown={debutGlisser}
              onDoubleClick={() => appliquer(PANNEAU_DEFAUT)}
              onKeyDown={clavier}
            >
              <span aria-hidden="true" />
            </div>
            <aside className="panneau-atelier panneau-studio" aria-label={`Propriétés — ${nom.atelier}`}>
              <p className="titre-proprietes">
                <Icone nom="reglages" taille={14} /> Propriétés
              </p>
              {children}
            </aside>
          </>
        )}

        {!compact && (
          <footer className="statut-studio" aria-label="Raccourcis">
            {outils && (
              <>
                <span>
                  <kbd>G</kbd> Déplacer
                </span>
                <span>
                  <kbd>R</kbd> Tourner
                </span>
                <span>
                  <kbd>S</kbd> Taille
                </span>
              </>
            )}
            <span>
              <kbd>N</kbd> Propriétés
            </span>
            {outils && (
              <span>
                <kbd>T</kbd> Outils
              </span>
            )}
            {aideVue && <span className="aide-statut">{aideVue}</span>}
          </footer>
        )}
      </div>
    </ContexteReplis.Provider>
  )
}

/** Étagère d'outils verticale, sur le bord gauche de la vue (comme la barre d'outils de Blender). */
function EtagereOutils({ outil, onOutil, desactive, chargement }: { outil: Outil; onOutil: (o: Outil) => void; desactive?: boolean; chargement?: boolean }) {
  return (
    <nav className="etagere-outils" role="toolbar" aria-orientation="vertical" aria-label="Outils de la vue">
      {OUTILS_VUE.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={outil === o}
          className={outil === o ? 'actif' : ''}
          onClick={() => onOutil(o)}
          disabled={desactive}
          title={`${o === 'taille' ? 'Taille' : OUTILS[o].geste} (${TOUCHE_OUTIL[o]})`}
        >
          <Icone nom={OUTILS[o].icone} taille={19} />
          <span>{o === 'taille' ? 'Taille' : OUTILS[o].geste}</span>
          <kbd>{TOUCHE_OUTIL[o]}</kbd>
        </button>
      ))}
      {chargement && <span className="spinner" aria-label="Chargement du modèle…" />}
    </nav>
  )
}

const ContexteReplis = createContext<{ replies: string[]; basculer: (id: string) => void }>({ replies: [], basculer: () => {} })

/**
 * Section repliable du panneau des propriétés (en-tête à triangle, comme les panneaux de Blender). Son état
 * replié ou ouvert est gardé dans ce navigateur : chacun compose l'atelier qui lui convient.
 */
export function PanneauSection({
  id,
  titre,
  icone,
  info,
  ouvertParDefaut = true,
  className,
  children,
}: {
  id: string
  titre: string
  icone: NomIcone
  /** Indication à droite de l'en-tête (« facultatif », nom de l'outil…). */
  info?: ReactNode
  ouvertParDefaut?: boolean
  className?: string
  children: ReactNode
}) {
  const { replies, basculer } = useContext(ContexteReplis)
  // L'identifiant est inversé quand la section est fermée par défaut : on garde ce que l'utilisateur a changé.
  const cle = ouvertParDefaut ? id : `+${id}`
  const ouvert = ouvertParDefaut ? !replies.includes(cle) : replies.includes(cle)
  return (
    <section className={`panneau-section ${ouvert ? 'ouvert' : ''} ${className ?? ''}`}>
      <button type="button" className="tete-section" aria-expanded={ouvert} onClick={() => basculer(cle)}>
        <Icone nom={ouvert ? 'bas' : 'droite'} taille={13} className="triangle" />
        <Icone nom={icone} taille={15} />
        <span>{titre}</span>
        {info && <small>{info}</small>}
      </button>
      {ouvert && <div className="corps-section">{children}</div>}
    </section>
  )
}

/**
 * Modèles de la scène : le modèle de l'animation (choix dans la bibliothèque ou import d'un GLB, avec son
 * animation intégrée) et « + Ajouter un modèle », qui ouvre le studio d'assemblage avec ce modèle déjà
 * posé. À la validation, les modèles réunis forment un nouveau modèle, contrôlé puis utilisé par l'animation.
 */
export function SceneModeles({
  animation,
  onAnimation,
  desactive,
  erreur,
  dossierPrioritaire,
}: {
  animation: Pick<Animation, 'type' | 'modeleId' | 'clipIndice' | 'lecture'>
  onAnimation: (p: Partial<Animation>) => void
  desactive?: boolean
  erreur?: boolean
  dossierPrioritaire?: string
}) {
  const etat = useEtat()
  const fichier = etat.fichiers.find((f) => f.id === animation.modeleId)
  const [studio, setStudio] = useState(false)
  const [preparation, setPreparation] = useState(false)
  const [probleme, setProbleme] = useState<string | null>(null)

  /** Modèle assemblé créé : contrôle automatique, validation, puis il remplace le modèle de l'animation. */
  async function integrer(f: Fichier) {
    setStudio(false)
    setPreparation(true)
    setProbleme(null)
    try {
      const controle = await attendreControle(f.id, 5 * 60_000)
      if (controle.statutControle === 'REFUSE') throw new Error(`Modèle assemblé refusé : ${controle.raisonRefus ?? 'non conforme'}.`)
      if (controle.statutControle !== 'CONFORME') await validerFichier(f.id)
      onAnimation({ modeleId: f.id, clipIndice: undefined })
    } catch (e) {
      setProbleme(messageErreur(e))
    } finally {
      setPreparation(false)
    }
  }

  return (
    <PanneauSection id="scene" titre={fichier ? 'Modèle de la scène' : 'Choisissez un modèle 3D'} icone="cube" className="studio-scene">
      <ChoixModele animation={animation} onChange={onAnimation} desactive={desactive || preparation} erreur={erreur} dossierPrioritaire={dossierPrioritaire} />
      {fichier && !desactive && (
        <button type="button" className="btn btn-secondaire btn-bloc ajout-modele" onClick={() => setStudio(true)} disabled={preparation}>
          {preparation ? <span className="spinner" /> : <Icone nom="plus" taille={16} />}
          {preparation ? 'Préparation de la scène…' : 'Ajouter un modèle à la scène'}
        </button>
      )}
      {probleme && (
        <p className="erreur-acces" role="alert">
          <Icone nom="alerte" taille={15} />
          {probleme}
        </p>
      )}
      {studio && fichier && (
        <Suspense fallback={null}>
          <StudioAssemblage depart={fichier} scene={{ usage: animation.type }} onFermer={() => setStudio(false)} onCree={(f) => void integrer(f)} />
        </Suspense>
      )}
    </PanneauSection>
  )
}

const AXES_ROTATION = [
  { axe: 'y', libelle: 'Sur lui-même' },
  { axe: 'x', libelle: 'Avant / arrière' },
  { axe: 'z', libelle: 'Gauche / droite' },
] as const

/** Rotation du modèle en quarts de tour (le cas courant : un modèle exporté couché), degrés au besoin. */
export function RotationStudio({
  rotation,
  onChange,
  desactive,
  partage = 0,
}: {
  rotation: Reglages3D['rotation']
  onChange: (r: Reglages3D['rotation']) => void
  desactive?: boolean
  partage?: number
}) {
  const tourner = (axe: 'x' | 'y' | 'z', v: number) => onChange({ ...rotation, [axe]: normaliserAngle(v) })
  const nulle = rotation.x === 0 && rotation.y === 0 && rotation.z === 0
  return (
    <div className="rotation-studio">
      {AXES_ROTATION.map(({ axe, libelle }) => (
        <div key={axe} className="ligne-rotation">
          <span>
            {libelle} <b>{rotation[axe]}°</b>
          </span>
          <button type="button" onClick={() => tourner(axe, rotation[axe] - 90)} disabled={desactive} aria-label={`${libelle} : −90°`}>
            −90°
          </button>
          <button type="button" onClick={() => tourner(axe, rotation[axe] + 90)} disabled={desactive} aria-label={`${libelle} : +90°`}>
            +90°
          </button>
        </div>
      ))}
      <div className="actions-reglage">
        <small className="aide-champ">Modèle couché ? Essayez −90° avant / arrière.</small>
        <button type="button" className="btn btn-texte petit" onClick={() => onChange({ x: 0, y: 0, z: 0 })} disabled={desactive || nulle}>
          <Icone nom="relancer" taille={13} /> Remettre à 0
        </button>
      </div>
      <details className="reglages-avances">
        <summary>Réglage au degré près</summary>
        {AXES_ROTATION.map(({ axe, libelle }) => (
          <Curseur key={axe} libelle={libelle} valeur={rotation[axe]} min={-180} max={180} pas={1} onChange={(v) => tourner(axe, v)} affichage={`${rotation[axe]}°`} desactive={desactive} />
        ))}
      </details>
      {partage > 0 && (
        <p className="note-partage">
          <Icone nom="info" taille={14} /> S’applique aussi {partage > 1 ? `aux ${partage} autres animations` : 'à l’autre animation'} de ce modèle.
        </p>
      )}
    </div>
  )
}

/** Son et durée de l'animation, dans le panneau des propriétés. */
export function SectionSon({ children }: { children: ReactNode }) {
  return (
    <PanneauSection id="son" titre="Son et durée" icone="son" info="facultatif" className="studio-son">
      {children}
    </PanneauSection>
  )
}

/** Réglages de l'outil choisi (Déplacer, Tourner, Taille) : la section « Transformation » du panneau. */
export function SectionOutil({ outil, children }: { outil: Outil; children: ReactNode }) {
  return (
    <PanneauSection id="transformation" titre="Transformation" icone={OUTILS[outil].icone} info={`${outil === 'taille' ? 'Taille' : OUTILS[outil].geste} · ${TOUCHE_OUTIL[outil] ?? ''}`} className="corps-studio">
      <div aria-live="polite" className="contenu-transformation">
        {children}
      </div>
    </PanneauSection>
  )
}

/** Réglages rares, repliés en bas du studio : lumière et vitesse, poids du fichier. */
export function ReglagesReplies({
  fichier,
  reglages3d,
  onReglages3d,
  desactive,
  tropLourd,
  ouvrir,
  avant,
}: {
  fichier: Fichier
  reglages3d: Reglages3D
  onReglages3d: (r: Reglages3D) => void
  desactive?: boolean
  tropLourd?: boolean
  /** Section ouverte d'emblée (atelier ouvert sur « Lumière » ou « Fichier »). */
  ouvrir?: Outil
  avant?: ReactNode
}) {
  return (
    <PanneauSection
      id="rendu"
      titre="Rendu et fichier"
      icone="soleil"
      ouvertParDefaut={!!tropLourd || ouvrir === 'rendu' || ouvrir === 'fichier'}
      info={
        tropLourd ? (
          <span className="pastille-alerte">
            <Icone nom="alerte" taille={12} /> trop lourd
          </span>
        ) : undefined
      }
      className="studio-replie"
    >
      {avant}
      <details className="reglages-avances" open={ouvrir === 'rendu'}>
        <summary>Lumière et vitesse</summary>
        <SectionRendu reglages={reglages3d} onChange={onReglages3d} desactive={desactive} />
      </details>
      <details className="reglages-avances" open={tropLourd || ouvrir === 'fichier'}>
        <summary>
          Poids du fichier
          {tropLourd && (
            <span className="pastille-alerte">
              <Icone nom="alerte" taille={12} /> trop lourd
            </span>
          )}
        </summary>
        <SectionFichier key={fichier.id} fichier={fichier} desactive={desactive} />
      </details>
    </PanneauSection>
  )
}
