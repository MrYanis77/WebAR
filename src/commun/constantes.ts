// Constantes métier partagées (package « commun » du cahier des charges).

export const DOMAINE_APPLICATION = 'https://experiences.montbeliard.fr'
export const VERSION_CHARTE = '1.0'

export const RAYON_PAR_DEFAUT_M = 50
/**
 * Sans reconnaissance dans ce délai, « Affiche non reconnue » : conseils et bouton « Afficher l'animation
 * devant moi ». L'animation n'est plus posée d'office devant le visiteur ; la recherche continue et elle se
 * pose sur l'affiche dès que celle-ci est reconnue (section 4.2).
 */
export const DELAI_AFFICHE_NON_RECONNUE_S = 8
/**
 * Placement par défaut d'une animation de lieu : hauteur du socle et taille, en mètres. Le spectacle
 * apparaît posé au sol devant le visiteur dès qu'il est dans la zone du lieu.
 */
export const PLACEMENT_LIEU_DEFAUT = { hauteurM: 0, tailleM: 12 } as const
export const LIMITE_SIGNALEMENTS_PAR_HEURE = 5
export const COMMENTAIRE_MAX = 500

/** Taille maximale d'un modèle 3D GLB (animations intégrées comprises). */
export const MODELE_3D_MAX_MO = 100

export const BUDGETS_3D = {
  AFFICHE: { poidsMo: MODELE_3D_MAX_MO, triangles: 30_000, texturePx: 1024, sonMo: 1 },
  LIEU: { poidsMo: MODELE_3D_MAX_MO, triangles: 200_000, texturePx: 2048, sonMo: 2 },
} as const

export const FORMATS_ACCEPTES = ['glb', 'mp3', 'm4a', 'aac', 'png', 'jpg', 'jpeg'] as const

export const MOTIFS_SIGNALEMENT = ['ILLICITE', 'TROMPEUR', 'CHOQUANT', 'PARTISAN', 'ATTEINTE_DROITS', 'AUTRE'] as const

export const SECTEURS = [
  'Culture & patrimoine',
  'Commerce',
  'Sport',
  'Tourisme',
  'Événementiel',
  'Restauration',
  'Association',
  'Autre',
]

/**
 * Nom de l'animation ajoutée aux GLB qui en contiennent plusieurs : elle les joue toutes ensemble
 * (l'aperçu <model-viewer> du back-office ne joue qu'une animation à la fois). Elle n'apparaît pas
 * dans la liste des clips.
 */
export const NOM_ANIMATION_COMBINEE = 'Toutes les animations (WebAR)'

/** Réglages par défaut d'un modèle 3D (atelier 3D) : le modèle tel qu'importé. */
export const REGLAGES_3D_DEFAUT = {
  rotation: { x: 0, y: 0, z: 0 },
  ancrage: 'sol',
  hauteur: 0,
  vitesse: 1,
  luminosite: 1,
} as const satisfies import('./types').Reglages3D

/**
 * Réglages complets (valeurs par défaut pour les champs absents). Une ancienne « échelle » enregistrée
 * par l'atelier est ignorée : la taille se règle au placement de l'animation.
 */
export function reglagesComplets(r?: Partial<import('./types').Reglages3D>): import('./types').Reglages3D {
  return {
    rotation: { ...REGLAGES_3D_DEFAUT.rotation, ...r?.rotation },
    ancrage: r?.ancrage ?? REGLAGES_3D_DEFAUT.ancrage,
    hauteur: r?.hauteur ?? REGLAGES_3D_DEFAUT.hauteur,
    vitesse: r?.vitesse ?? REGLAGES_3D_DEFAUT.vitesse,
    luminosite: r?.luminosite ?? REGLAGES_3D_DEFAUT.luminosite,
    ...(r?.clipsInactifs?.length ? { clipsInactifs: [...r.clipsInactifs] } : {}),
  }
}

/** Optimisation proposée par défaut : textures 1024 px en WebP, géométrie compressée, sans simplification. */
export const OPTIMISATION_DEFAUT = { textureMaxPx: 1024, webp: true, simplification: 0, compression: true } as const satisfies import('./types').ParametresOptimisation

/** Animation d'affiche par défaut : devant l'affiche, 1,5 fois sa hauteur, sans déplacement. */
export const REGLAGE_AFFICHE_RA_DEFAUT: Readonly<import('./types').ReglageAfficheRA> = { position: 'devant', taille: 1.5 }

/**
 * Déplacement maximal du modèle d'une animation d'affiche autour de l'affiche, en mètres : le visiteur
 * la scanne entre 0,5 et 3 m (BNF-05), l'animation reste dans cette zone.
 */
export const RAYON_AFFICHE_M = 3

/**
 * Catégories des lieux de spectacle : une liste fixe, traduite (audit du 30/11 : on choisit une catégorie
 * existante au lieu d'en créer une). Elles servent de filtre dans l'agenda des visiteurs.
 */
export const CATEGORIES_LIEU: { fr: string; en: string; de: string }[] = [
  { fr: 'Patrimoine et histoire', en: 'Heritage & history', de: 'Kulturerbe & Geschichte' },
  { fr: 'Musée', en: 'Museum', de: 'Museum' },
  { fr: 'Culture et spectacles', en: 'Culture & shows', de: 'Kultur & Aufführungen' },
  { fr: 'Musique', en: 'Music', de: 'Musik' },
  { fr: 'Parc et nature', en: 'Parks & nature', de: 'Parks & Natur' },
  { fr: 'Sport', en: 'Sport', de: 'Sport' },
  { fr: 'Commerce et marché', en: 'Shops & markets', de: 'Handel & Märkte' },
  { fr: 'Fêtes et événements', en: 'Festivals & events', de: 'Feste & Veranstaltungen' },
  { fr: 'Vie locale', en: 'Local life', de: 'Stadtleben' },
]
