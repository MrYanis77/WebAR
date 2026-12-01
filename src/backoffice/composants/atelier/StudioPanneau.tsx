// Interface des deux ateliers 3D (atelier affiche, atelier spectacle), inspirée de Blender et modulable
// (retours « Problème.docx », novembre 2026) :
//  · étagère d'outils verticale sur la vue : Déplacer (G), Tourner (R), Taille (S), comme dans Blender ;
//  · panneau « Propriétés » à droite, toujours affiché, redimensionnable, fait de sections repliables.
// La barre du haut et la barre d'état ont été retirées (audit du 30/11). Tout reste sur un seul écran : plus de parcours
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
const DISPOSITION_DEFAUT: Disposition = { replies: [] }
function lireDisposition(): Disposition {
  const d = lireStockage<Partial<Disposition>>(CLE_DISPOSITION, DISPOSITION_DEFAUT)
  return { replies: Array.isArray(d.replies) ? d.replies : [] }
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
  atelier = 'LIEU',
  outils,
}: {
  compact?: boolean
  vue: ReactNode
  children: ReactNode
  /** Atelier affiche ou atelier spectacle : nommé pour les lecteurs d'écran. */
  atelier?: Usage
  /** Outils qui ont des poignées dans la vue : étagère verticale et raccourcis G, R, S. */
  outils?: { outil: Outil; onOutil: (o: Outil) => void; desactive?: boolean; chargement?: boolean }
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
  // Raccourcis clavier façon Blender (G, R, S). La fonction lue est toujours la dernière reçue.
  const outilsRef = useRef(outils)
  outilsRef.current = outils
  useEffect(() => {
    const f = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || saisieEnCours(e)) return
      const o = RACCOURCIS[e.key.toLowerCase()]
      const courant = outilsRef.current
      if (!o || !courant || courant.desactive) return
      courant.onOutil(o)
      e.preventDefault()
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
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

  const partVue = total ? Math.round(((total - Math.min(largeur, total - VUE_MIN)) / total) * 100) : undefined
  const nom = LIBELLES_ATELIER[atelier]
  return (
    <ContexteReplis.Provider value={{ replies: disposition.replies, basculer: (id) => changerDisposition({ replies: disposition.replies.includes(id) ? disposition.replies.filter((x) => x !== id) : [...disposition.replies, id] }) }}>
      <div
        ref={conteneur}
        className={`atelier-integre studio studio-blender sans-barres ${compact ? 'pile' : ''} ${glisse ? 'redimension' : ''}`}
        style={{ '--largeur-panneau': `${largeur}px` } as CSSProperties}
      >
        {/* Plus de barre du haut ni de barre d'état (audit du 30/11) : leurs informations, trop petites,
            n'apportaient rien, et le panneau des propriétés reste toujours affiché. */}
        <div className="atelier-integre-vue">
          {vue}
          {outils && <EtagereOutils {...outils} />}
        </div>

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
  reglages3d,
  onReglages3d,
}: {
  animation: Pick<Animation, 'type' | 'modeleId' | 'clipIndice' | 'lecture'>
  onAnimation: (p: Partial<Animation>) => void
  desactive?: boolean
  erreur?: boolean
  dossierPrioritaire?: string
  /** Réglages du modèle (animations fusionnées désactivées). */
  reglages3d?: Reglages3D
  onReglages3d?: (r: Reglages3D) => void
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
      <ChoixModele
        animation={animation}
        onChange={onAnimation}
        desactive={desactive || preparation}
        erreur={erreur}
        dossierPrioritaire={dossierPrioritaire}
        reglages3d={reglages3d}
        onReglages3d={onReglages3d}
      />
      {fichier && !desactive && (
        <button type="button" className="btn btn-secondaire btn-bloc ajout-modele" onClick={() => setStudio(true)} disabled={preparation}>
          {preparation ? <span className="spinner" /> : <Icone nom="plus" taille={16} />}
          {preparation ? 'Préparation de la scène…' : 'Ajouter un modèle à la scène'}
        </button>
      )}
      {fichier && !desactive && !preparation && (
        <small className="aide-champ">Les modèles ajoutés sont fusionnés en un seul, avec toutes leurs animations, qui jouent ensemble.</small>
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
