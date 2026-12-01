// Atelier spectacle : l'atelier 3D de l'animation d'un spectacle. D'un côté la carte (satellite,
// bâtiments en relief, modèle et poignées), de l'autre un seul panneau : les modèles de la scène (avec
// « + Ajouter un modèle »), la section « Transformation » en trois parties toujours visibles — Déplacer (G),
// Pivoter (R), Dimensions (S) — et les réglages rares, repliés (audit du 30/11).
import { useState, type ReactNode } from 'react'
import type * as THREE from 'three'
import { BUDGETS_3D, PLACEMENT_LIEU_DEFAUT } from '../../../commun/constantes'
import { capVers, distanceM } from '../../../commun/geo'
import { Icone } from '../../../commun/Icone'
import { useEtat } from '../../../commun/store'
import type { Animation, Lieu, PlacementGps, Reglages3D } from '../../../commun/types'
import { useSession } from '../../session'
import { metres } from '../sceneApercu'
import { Curseur, OUTILS_VUE, useAutresAnimationsDuModele, virgule, type Outil } from './OutilsAtelier'
import { PanneauSection, ReglagesReplies, RotationStudio, SceneModeles, SectionSon, StudioRedimensionnable } from './StudioPanneau'
import { TAILLE_MONUMENT, VueMonument } from './VueMonument'

const TAILLES_RAPIDES = [2, 5, 12, 25, 50]
const CAPS: { libelle: string; cap: number }[] = [
  { libelle: 'Nord', cap: 0 },
  { libelle: 'Est', cap: 90 },
  { libelle: 'Sud', cap: 180 },
  { libelle: 'Ouest', cap: 270 },
]

/**
 * Position précise du modèle 3D (dans « Coordonnées GPS précises », replié) : coordonnées GPS à 6 décimales
 * (≈ 10 cm, comme le panneau ?diag de l'application visiteur), hauteur du socle, orientation, taille, et
 * position par rapport au point du spectacle. Les coordonnées se copient d'un clic (essais sur le terrain).
 */
function PositionPrecise({ placement, lieu }: { placement: PlacementGps; lieu: Pick<Lieu, 'latitude' | 'longitude'> }) {
  const [copie, setCopie] = useState(false)
  const coordonnees = `${placement.latitude.toFixed(6)}, ${placement.longitude.toFixed(6)}`
  const ecart = distanceM(lieu, placement)
  const copier = () => {
    void navigator.clipboard
      ?.writeText(coordonnees)
      .then(() => {
        setCopie(true)
        window.setTimeout(() => setCopie(false), 1500)
      })
      .catch(() => {})
  }
  return (
    <div className="position-precise" aria-label="Position précise du modèle 3D">
      <div className="position-precise-tete">
        <span className="etiquette">Point du modèle</span>
        <button type="button" className="btn btn-texte petit" onClick={copier} title="Copier les coordonnées GPS">
          <Icone nom={copie ? 'check' : 'copie'} taille={13} /> {copie ? 'Copié' : 'Copier'}
        </button>
      </div>
      <code className="position-precise-coords">{coordonnees}</code>
      <dl>
        <div>
          <dt>Socle</dt>
          <dd>{virgule(placement.hauteurM)} m du sol</dd>
        </div>
        <div>
          <dt>Avant</dt>
          <dd>{placement.orientationDeg === undefined ? 'face au visiteur' : `${placement.orientationDeg}° (${nomCap(placement.orientationDeg)})`}</dd>
        </div>
        <div>
          <dt>Taille</dt>
          <dd>{virgule(placement.tailleM)} m</dd>
        </div>
        <div>
          <dt>Point du spectacle</dt>
          <dd>{ecart < 0.1 ? 'dessus' : `à ${virgule(Math.round(ecart * 10) / 10)} m, cap ${Math.round(capVers(lieu, placement))}°`}</dd>
        </div>
      </dl>
    </div>
  )
}

/** Direction cardinale la plus proche d'un cap (degrés). */
function nomCap(cap: number): string {
  return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round((((cap % 360) + 360) % 360) / 45) % 8]
}

/** Position d'une animation de monument sans placement personnalisé (comme l'application visiteur). */
export const placementParDefaut = (l: Pick<Lieu, 'latitude' | 'longitude'>): PlacementGps => ({ latitude: l.latitude, longitude: l.longitude, ...PLACEMENT_LIEU_DEFAUT })

export default function AtelierMonument({
  animation,
  onAnimation,
  reglages3d,
  onReglages3d,
  lieu,
  entete,
  desactive,
  choixModele = true,
  compact,
  erreurModele,
  outilInitial = 'position',
  son,
}: {
  animation: Animation
  onAnimation: (p: Partial<Animation>) => void
  reglages3d: Reglages3D
  onReglages3d: (r: Reglages3D) => void
  lieu: Pick<Lieu, 'nom' | 'latitude' | 'longitude' | 'rayonM'>
  entete?: ReactNode
  desactive?: boolean
  choixModele?: boolean
  compact?: boolean
  erreurModele?: boolean
  outilInitial?: Outil
  /** Son, durée et lancement de l'animation : section toujours visible du panneau. */
  son?: ReactNode
}) {
  const etat = useEtat()
  const session = useSession()
  const fichier = etat.fichiers.find((f) => f.id === animation.modeleId)
  const [outil, setOutil] = useState<Outil>(() => (OUTILS_VUE.includes(outilInitial) ? outilInitial : 'position'))
  const [dimsUnite, setDimsUnite] = useState<THREE.Vector3 | null>(null)
  const autresAnimations = useAutresAnimationsDuModele(animation.modeleId, animation.id || undefined)
  const modeleVerrouille = desactive || !fichier || (session.role !== 'AGENT' && fichier.proprietaireId !== session.partenaireId)
  const budget = BUDGETS_3D[animation.type]
  const tropLourd = !!fichier && ((fichier.nbTriangles ?? 0) > budget.triangles || fichier.tailleOctets > budget.poidsMo * 1_000_000)

  const parDefaut = !animation.placement
  const placement = animation.placement ?? placementParDefaut(lieu)
  const maj = (p: Partial<PlacementGps>) => onAnimation({ placement: { ...placement, ...p } })
  const ecart = distanceM(lieu, placement)
  const horsRayon = ecart > lieu.rayonM
  const dims = dimsUnite && fichier ? dimsUnite.clone().multiplyScalar(placement.tailleM) : null
  const faceVisiteur = placement.orientationDeg === undefined
  /** Sans modèle (ou en lecture seule), la section « Transformation » est grisée mais reste visible. */
  const inactif = desactive || !fichier
  const choisirOutil = (o: Outil) => () => {
    if (!inactif) setOutil(o)
  }

  return (
    <StudioRedimensionnable
      compact={compact}
      outils={fichier ? { outil, onOutil: setOutil, desactive } : undefined}
      vue={
        <VueMonument
          lieu={lieu}
          placement={placement}
          onPlacement={(p) => onAnimation({ placement: p })}
          modeleUrl={fichier?.url}
          clipIndice={animation.clipIndice}
          lecture={animation.lecture}
          reglages3d={reglages3d}
          outil={fichier ? outil : 'rendu'}
          onOutil={setOutil}
          onDimensions={setDimsUnite}
          desactive={desactive}
        />
      }
    >
      {entete && (
        <PanneauSection id="animation" titre="Animation" icone="lecture">
          {entete}
        </PanneauSection>
      )}
      {choixModele && <SceneModeles animation={animation} onAnimation={onAnimation} desactive={desactive} erreur={erreurModele} reglages3d={reglages3d} onReglages3d={modeleVerrouille ? undefined : onReglages3d} />}

      {/* Transformation : toujours visible (grisée tant qu'aucun modèle n'est choisi), en trois parties.
          Tous les réglages restent affichés quel que soit l'outil choisi dans la vue (avant, la hauteur et
          la taille apparaissaient et disparaissaient) ; le déplacement se fait sur la carte. */}
      <PanneauSection id="transformation" titre="Transformation" icone="deplacer" className={`corps-studio transformation-3 ${inactif ? 'grisee' : ''}`}>
        {!fichier && <p className="outil-vide">Choisissez d’abord un modèle 3D : ces réglages s’activent dès qu’il est placé sur la carte.</p>}

        <PartieTransformation titre="Déplacer" touche="G" consigne="Appuyez sur G et déplacez le modèle 3D sur la carte." actif={!inactif && outil === 'position'} onChoisir={choisirOutil('position')} desactive={inactif}>
          {fichier && (
            <p className={`etat-reglage ${horsRayon ? 'alerte' : ''}`}>
              <Icone nom={horsRayon ? 'alerte' : 'pin'} taille={16} />
              <span>
                {parDefaut || ecart < 1 ? 'Sur le point du spectacle.' : `À ${metres(ecart)} du point du spectacle.`}
                {horsRayon && ` Hors du rayon de ${lieu.rayonM} m : le visiteur risque de ne pas le voir.`}
              </span>
            </p>
          )}
          <Curseur libelle="Hauteur au-dessus du sol" valeur={placement.hauteurM} min={0} max={80} pas={0.5} onChange={(v) => maj({ hauteurM: v })} affichage={`${virgule(placement.hauteurM)} m`} desactive={inactif} />
          <div className="actions-reglage">
            <button type="button" className="btn btn-secondaire petit" onClick={() => maj({ latitude: lieu.latitude, longitude: lieu.longitude })} disabled={inactif || ecart < 1}>
              <Icone nom="pin" taille={14} /> Revenir sur le point du spectacle
            </button>
            <button type="button" className="btn btn-texte petit" onClick={() => onAnimation({ placement: undefined })} disabled={inactif || parDefaut}>
              <Icone nom="relancer" taille={13} /> Par défaut
            </button>
          </div>
        </PartieTransformation>

        <PartieTransformation titre="Pivoter" touche="R" consigne="Appuyez sur R et faites tourner le modèle." actif={!inactif && outil === 'rotation'} onChoisir={choisirOutil('rotation')} desactive={inactif}>
          <label className="case case-mise-en-avant">
            <input type="checkbox" checked={faceVisiteur} onChange={(e) => maj({ orientationDeg: e.target.checked ? undefined : 180 })} disabled={inactif} />
            <span>
              <strong>Toujours face au visiteur</strong>
              <small>Conseillé : il se tourne vers chaque personne.</small>
            </span>
          </label>
          {!faceVisiteur && (
            <>
              <Curseur libelle="Direction de l’avant" valeur={placement.orientationDeg ?? 180} min={0} max={359} pas={1} onChange={(v) => maj({ orientationDeg: v })} affichage={`${placement.orientationDeg}°`} desactive={inactif} />
              <div className="boutons-rapides" role="group" aria-label="Directions rapides">
                {CAPS.map((c) => (
                  <button key={c.cap} type="button" className={placement.orientationDeg === c.cap ? 'actif' : ''} onClick={() => maj({ orientationDeg: c.cap })} disabled={inactif}>
                    {c.libelle}
                  </button>
                ))}
              </div>
            </>
          )}
          {fichier && (
            <details className="reglages-avances" open={reglages3d.rotation.x !== 0 || reglages3d.rotation.z !== 0}>
              <summary>Le modèle est couché ou penché ?</summary>
              <RotationStudio rotation={reglages3d.rotation} onChange={(rotation) => onReglages3d({ ...reglages3d, rotation })} desactive={modeleVerrouille} partage={autresAnimations.length} />
            </details>
          )}
        </PartieTransformation>

        <PartieTransformation titre="Dimensions" touche="S" consigne="Appuyez sur S et changez la taille du modèle." actif={!inactif && outil === 'taille'} onChoisir={choisirOutil('taille')} desactive={inactif}>
          <Curseur
            libelle="Taille (plus grande dimension)"
            valeur={Math.log10(placement.tailleM)}
            min={Math.log10(TAILLE_MONUMENT.min)}
            max={Math.log10(TAILLE_MONUMENT.max)}
            pas={0.01}
            onChange={(v) => maj({ tailleM: Number((10 ** v).toFixed(1)) })}
            affichage={`${virgule(placement.tailleM)} m`}
            desactive={inactif}
          />
          <div className="boutons-rapides" role="group" aria-label="Tailles rapides">
            {TAILLES_RAPIDES.map((t) => (
              <button key={t} type="button" className={placement.tailleM === t ? 'actif' : ''} onClick={() => maj({ tailleM: t })} disabled={inactif}>
                {t} m
              </button>
            ))}
          </div>
          {dims && (
            <p className="resume-taille">
              <b>{metres(dims.x)}</b> × <b>{metres(dims.y)}</b> × <b>{metres(dims.z)}</b> · un étage ≈ 3 m.
            </p>
          )}
        </PartieTransformation>

        {/* Coordonnées précises : facultatives et repliées (elles prenaient beaucoup de place). */}
        {fichier && (
          <details className="reglages-avances">
            <summary>Coordonnées GPS précises</summary>
            <PositionPrecise placement={placement} lieu={lieu} />
            <div className="champs-coordonnees">
              <label className="champ">
                <span className="etiquette">Latitude</span>
                <input type="number" step="0.000001" value={placement.latitude} onChange={(e) => maj({ latitude: Number(e.target.value) })} disabled={inactif} />
              </label>
              <label className="champ">
                <span className="etiquette">Longitude</span>
                <input type="number" step="0.000001" value={placement.longitude} onChange={(e) => maj({ longitude: Number(e.target.value) })} disabled={inactif} />
              </label>
            </div>
          </details>
        )}
      </PanneauSection>
      {son && <SectionSon>{son}</SectionSon>}
      {fichier && (
        <ReglagesReplies
          fichier={fichier}
          reglages3d={reglages3d}
          onReglages3d={onReglages3d}
          desactive={modeleVerrouille}
          tropLourd={tropLourd}
          ouvrir={outilInitial}
          avant={
            <p className="note-partage">
              <Icone nom="ampoule" taille={15} /> Pour le voir en vrai : publiez, puis allez sur place avec un téléphone (rayon de {lieu.rayonM} m).
            </p>
          }
        />
      )}
    </StudioRedimensionnable>
  )
}

/**
 * Une partie de la section « Transformation » : son nom et sa touche (comme dans Blender), une consigne
 * d'une ligne, puis ses réglages. Toucher l'en-tête choisit aussi l'outil correspondant dans la vue.
 */
function PartieTransformation({
  titre,
  touche,
  consigne,
  actif,
  onChoisir,
  desactive,
  children,
}: {
  titre: string
  touche: string
  consigne: string
  actif: boolean
  onChoisir: () => void
  desactive?: boolean
  children: ReactNode
}) {
  return (
    <div className={`partie-transformation ${actif ? 'actif' : ''}`}>
      <button type="button" className="tete-partie" onClick={onChoisir} disabled={desactive} aria-pressed={actif}>
        <strong>{titre}</strong>
        <kbd>{touche}</kbd>
        <small>{consigne}</small>
      </button>
      <div className="corps-partie">{children}</div>
    </div>
  )
}
