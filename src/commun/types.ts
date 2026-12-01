// Types partagés entre l'application visiteur, le back-office et l'API (réponses JSON).
// Ils reprennent les tables du cahier des charges technique (section 7).

export type Langue = 'fr' | 'en' | 'de'
export type Role = 'AGENT' | 'PARTENAIRE'
export type StatutCompte = 'EN_ATTENTE' | 'VERIFIE' | 'REFUSE' | 'SUSPENDU'
export type StatutContenu = 'BROUILLON' | 'PUBLIEE' | 'SUSPENDUE' | 'RETIREE'
export type StatutControle = 'EN_COURS' | 'CONFORME' | 'REFUSE'
export type TypeFichier = 'MODELE_3D' | 'SON' | 'IMAGE'
export type TypeAnimation = 'AFFICHE' | 'LIEU'
export type Declencheur = 'AFFICHE' | 'MONUMENT' | 'MANUEL'
export type MotifSignalement = 'ILLICITE' | 'TROMPEUR' | 'CHOQUANT' | 'PARTISAN' | 'ATTEINTE_DROITS' | 'AUTRE'
export type StatutSignalement = 'NOUVEAU' | 'EN_COURS' | 'TRAITE'
export type ActionDecision = 'MAINTENIR' | 'SUSPENDRE' | 'SUPPRIMER' | 'REACTIVER'

export type Texte3 = { fr: string; en: string; de: string }

export interface Lieu {
  id: string
  nom: string
  nomCourt: string
  categorie: Texte3
  adresse: string
  description: Texte3
  latitude: number
  longitude: number
  rayonM: number
  /** Fichier image de la fiche (identifiant et URL servie par l'API). */
  visuelId?: string
  image?: string
  scoreDomicile?: number
  scoreExterieur?: number
  equipeDomicile?: string
  equipeExterieur?: string
  competition?: string
  minute?: string
  scoreMajLe?: string
  actif: boolean
  accesLibre: boolean
  /** Spectacle proposé par un partenaire (vide : la Ville) et son état de validation par la mairie. */
  proprietaireId?: string
  /** Nom de la structure partenaire qui propose le spectacle (affiché aux visiteurs). */
  partenaire?: string
  validation?: ValidationLieu
  motifValidation?: string
}

export interface Compte {
  id: string
  email: string
  role: Role
  statut: StatutCompte
  motifStatut?: string
  creeLe: string
}

export interface Partenaire {
  id: string
  compteId: string
  nomStructure: string
  secteur: string
  adresse: string
  contactNom: string
  contactTelephone?: string
  email: string
  statut: StatutCompte
  motifStatut?: string
  charteAccepteeLe?: string
  creeLe: string
}

/** Animation intégrée à un fichier GLB (gltf.animations). */
export interface ClipGlb {
  id?: string
  /** Position du clip dans le fichier GLB (par défaut : son rang dans la liste). */
  indice?: number
  nom: string
  dureeS: number
  pistes: number
}

/**
 * Réglages d'un modèle 3D, sans modifier le fichier : appliqués par Three.js dans l'application visiteur
 * et dans les aperçus du back-office (atelier 3D). La taille n'en fait pas partie : elle se règle à un
 * seul endroit, là où l'animation est placée (par rapport à l'affiche, ou en mètres autour du monument).
 */
export interface Reglages3D {
  /** Rotation (degrés) pour redresser un modèle exporté couché ou mal orienté. */
  rotation: { x: number; y: number; z: number }
  /** Point posé à la position de l'animation : le socle (au sol) ou le centre du modèle. */
  ancrage: 'sol' | 'centre'
  /** Décalage vertical, en fraction de la taille du modèle (−1 à 1). */
  hauteur: number
  /** Vitesse de lecture des animations intégrées (1 = normale). */
  vitesse: number
  /** Intensité de l'éclairage du modèle (1 = normale). */
  luminosite: number
  /**
   * Animations fusionnées : indices des animations du modèle désactivées par l'éditeur (audit du 01/12 :
   * « je ne peux pas cliquer dessus pour les désactiver »). Vide ou absent : toutes jouent ensemble.
   */
  clipsInactifs?: number[]
}

/** Placement d'une animation d'affiche par rapport à l'affiche reconnue (section 5.3). */
export interface ReglageAfficheRA {
  /** Point de départ : devant l'affiche, ou posé sur son bord haut. */
  position: 'devant' | 'dessus'
  /** Plus grande dimension du modèle, en hauteurs d'affiche (1 = hauteur de l'affiche). */
  taille: number
  /**
   * Déplacement depuis le point de départ, en mètres, dans le repère de l'affiche face au visiteur :
   * x vers la droite, y vers le haut, z vers le visiteur. Longueur limitée à RAYON_AFFICHE_M (3 m).
   */
  decalage?: { x: number; y: number; z: number }
}

/** Paramètres de l'optimisation d'un modèle par le serveur (glTF-Transform). */
export interface ParametresOptimisation {
  /** Côté maximal des textures en pixels ; vide = taille conservée. */
  textureMaxPx: number | null
  /** Textures réencodées en WebP (plus légères). */
  webp: boolean
  /** Part des triangles retirés par simplification (0 à 0,9). */
  simplification: number
  /** Compression de la géométrie (Meshopt). */
  compression: boolean
}

export interface MesureModele {
  octets: number
  triangles: number
  texturePx: number
}

/** Dernière optimisation d'un modèle (l'original est conservé et peut être restauré). */
export interface Optimisation {
  etat: 'EN_COURS' | 'TERMINEE' | 'ECHEC'
  parametres: ParametresOptimisation
  avant: MesureModele
  apres?: MesureModele
  erreur?: string
  le: string
}

export interface Fichier {
  id: string
  proprietaireId: string
  type: TypeFichier
  nomOriginal: string
  /** Dossier de rangement de la bibliothèque (affiche, modèle 3D et son d'un même projet). */
  dossier?: string
  tailleOctets: number
  nbTriangles?: number
  textureMaxPx?: number
  clips?: ClipGlb[]
  dureeS?: number
  statutControle: StatutControle
  raisonRefus?: string
  creeLe: string
  usage: 'AFFICHE' | 'LIEU'
  /** URL du fichier servi par l'API (/uploads/...). */
  url: string
  largeurPx?: number
  hauteurPx?: number
  /** Contrôle automatique terminé : aperçu prêt, en attente de validation par l'éditeur. */
  controleTermine?: boolean
  /** Modèle 3D : réglages de l'atelier 3D (vide = valeurs par défaut). */
  reglages3d?: Reglages3D
  /** Modèle 3D : dernière optimisation par le serveur. */
  optimisation?: Optimisation
  /** Modèle 3D optimisé : l'original est conservé et peut être restauré. */
  aOriginal?: boolean
}

/**
 * Placement GPS en 3D d'une animation de lieu : le téléphone pose le modèle à cette position
 * (convertie dans le repère SLAM grâce au GPS et à la boussole) dès que le visiteur est dans le rayon.
 */
export interface PlacementGps {
  latitude: number
  longitude: number
  /** Hauteur du socle du modèle au-dessus du sol, en mètres. */
  hauteurM: number
  /** Cap vers lequel est tournée la face avant du modèle (0 = nord, 90 = est) ; vide = face au visiteur. */
  orientationDeg?: number
  /** Plus grande dimension du modèle, en mètres. */
  tailleM: number
}

export interface Animation {
  id: string
  proprietaireId: string
  titre: string
  type: TypeAnimation
  lieuId?: string
  modeleId?: string
  /** Indice du clip du GLB à jouer ; vide = tous les clips. */
  clipIndice?: number
  lecture?: 'BOUCLE' | 'UNE_FOIS'
  sonId?: string
  declencheur: Declencheur
  dureeS: number
  debut: string
  fin?: string
  statut: StatutContenu
  transcription: Texte3
  lancements: number
  modifieLe: string
  /** Réglages du modèle 3D (atelier 3D) : taille, rotation, ancrage, vitesse, luminosité. */
  reglages3d?: Reglages3D
  /** Animation d'affiche : position (devant, au-dessus) et taille par rapport à l'affiche. */
  reglageAffiche?: ReglageAfficheRA
  /** Animation de lieu : position du modèle dans l'espace (vide = position du lieu, valeurs par défaut). */
  placement?: PlacementGps
  /** URL du modèle GLB et du son, pour l'aperçu et l'application visiteur. */
  modeleUrl?: string
  sonUrl?: string
}

export interface Zone {
  id: string
  nom: string
  adresse: string
  latitude: number
  longitude: number
  regles: string
  format: string
  active: boolean
  /** Emplacement proposé par un partenaire (identifiant du partenaire), en attente de validation par un agent. */
  proposePar?: string
}

export interface ConditionsPublication {
  compteVerifie: boolean
  fichiersConformes: boolean
  charteAcceptee: boolean
  zoneAttribuee: boolean
}

/** Position du QR code sur l'affiche, en fractions de la largeur et de la hauteur. */
export interface PlacementQr {
  x: number
  y: number
  taille: number
  fond: boolean
  mention: boolean
}

export interface ImageAffiche {
  nom: string
  largeur: number
  hauteur: number
  octets: number
  url?: string
}

/**
 * Cible de reconnaissance 8th Wall (image target), au format lu par XR8.XrController.configure({ imageTargetData }).
 * Générée par le serveur à partir du visuel de l'affiche (même format que
 * l'outil officiel @8thwall/image-target-cli) : recadrage 3:4 et image de luminance 480 × 640.
 */
export interface CibleImage {
  /** Nom unique parmi les cibles actives, renvoyé dans les événements reality.imagefound. */
  name: string
  type: 'PLANAR'
  /** URL de l'image de luminance (niveaux de gris, 480 × 640). */
  imagePath: string
  metadata: null
  /** Recadrage dans l'image d'origine (tournée d'un quart de tour si elle est en paysage). */
  properties: { left: number; top: number; width: number; height: number; isRotated: boolean; originalWidth: number; originalHeight: number }
}

export interface Affiche {
  id: string
  proprietaireId: string
  /** Fichier IMAGE de l'affiche importée. */
  imageId?: string
  image?: ImageAffiche
  qr?: PlacementQr
  format?: string
  animationAfficheId: string
  /** Lieu promu : la carte s'ouvre dessus après l'animation de l'affiche. */
  lieuId: string
  /** Spectacle du lieu mis en avant (facultatif). */
  animationLieuId?: string
  nom: string
  accroche: string
  texte: string
  codeQr: string
  zoneId?: string
  zoneProposeeId?: string
  debut: string
  fin: string
  statut: StatutContenu
  fichiersConformes: boolean
  /** Les 4 conditions de publication calculées par le serveur (BF-42). */
  conditions?: ConditionsPublication
  scans: number
  modifieLe: string
}

export interface Signalement {
  id: string
  afficheId?: string
  animationId?: string
  motif: MotifSignalement
  commentaire?: string
  statut: StatutSignalement
  creeLe: string
}

export interface Decision {
  id: string
  agent: string
  signalementIds: string[]
  contenuType: 'AFFICHE' | 'ANIMATION' | 'FICHIER' | 'COMPTE'
  contenuId: string
  action: ActionDecision
  motif: string
  decideLe: string
  reponsePartenaire?: string
  reexamenDemande: boolean
}

export interface EntreeJournal {
  id: string
  date: string
  auteur: string
  action: string
  objetType: string
  objet: string
  details?: string
}

export interface Session {
  role: Role
  nom: string
  email: string
  structure: string
  partenaireId?: string
}

export interface PointStat {
  jour: string
  scans: number
  lancements: number
}

/** Compte (agent ou partenaire) tel que la page « Comptes » des agents et « Mon compte » le montrent. */
export interface Utilisateur {
  id: string
  role: Role
  nom: string
  email: string
  statut: StatutCompte
  motifStatut?: string
  creeLe: string
  derniereConnexion?: string
  partenaireId?: string
  nomStructure?: string
  secteur?: string
  adresse?: string
  contactTelephone?: string
  charteAccepteeLe?: string
}

/** Notification de l'espace : entrée du journal, avec son état de lecture. */
export interface Notification extends EntreeJournal {
  nouvelle: boolean
}

/** Spectacle proposé par un partenaire : validé ou refusé par un agent. */
export type ValidationLieu = 'VALIDE' | 'BROUILLON' | 'PROPOSE' | 'REFUSE'
