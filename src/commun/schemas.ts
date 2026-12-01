// Schémas Zod partagés par l'API (validation des requêtes) et l'application (formulaires) :
// une règle modifiée ici s'applique partout (package « commun » du cahier des charges).
import { z } from 'zod'
import { COMMENTAIRE_MAX, MOTIFS_SIGNALEMENT, RAYON_AFFICHE_M, SECTEURS } from './constantes'

/** Identifiant envoyé par l'application (chaîne) ou les tests (nombre). */
export const zId = z.coerce.number().int().positive()
/** Date locale « AAAA-MM-JJTHH:MM:SS » ou « AAAA-MM-JJ ». */
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/, 'Date invalide')
const texte = (max: number) => z.string().trim().min(1, 'Champ obligatoire').max(max)
const texteLibre = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // Texte brut : aucune balise ni lien (BNF-18, BF-46).
    .transform((s) => s.replace(/<[^>]*>/g, ''))

export const zTexte3 = z.object({ fr: texte(5000), en: z.string().max(5000).default(''), de: z.string().max(5000).default('') })

/**
 * Mot de passe sécurisé (audit du 01/12) : 12 caractères au moins, avec une minuscule, une majuscule,
 * un chiffre et un caractère spécial. Les mêmes règles s'affichent, cochées une à une, dans les formulaires.
 */
export const REGLES_MOT_DE_PASSE: { libelle: string; test: (m: string) => boolean }[] = [
  { libelle: '12 caractères minimum', test: (m) => m.length >= 12 },
  { libelle: 'Une minuscule', test: (m) => /[a-zà-ÿ]/.test(m) },
  { libelle: 'Une majuscule', test: (m) => /[A-ZÀ-Ý]/.test(m) },
  { libelle: 'Un chiffre', test: (m) => /\d/.test(m) },
  { libelle: 'Un caractère spécial (! ? - _ @ # …)', test: (m) => /[^A-Za-zÀ-ÿ0-9]/.test(m) },
]
export const motDePasseSecurise = (m: string) => REGLES_MOT_DE_PASSE.every((r) => r.test(m))
export const zMotDePasse = z
  .string()
  .max(200)
  .refine(motDePasseSecurise, 'Mot de passe trop faible : 12 caractères minimum, avec une minuscule, une majuscule, un chiffre et un caractère spécial.')

/**
 * Numéro de téléphone français, saisi après l'indicatif +33 (fixe ou mobile, 0 initial facultatif).
 * Renvoie le numéro au format international « +33 6 12 34 56 78 », ou null s'il est invalide.
 */
export function normaliserTelephone(saisie: string): string | null {
  let n = saisie.replace(/[\s.\-()]/g, '')
  if (n.startsWith('+33')) n = n.slice(3)
  else if (n.startsWith('0033')) n = n.slice(4)
  if (n.startsWith('0')) n = n.slice(1)
  if (!/^[1-9]\d{8}$/.test(n)) return null
  return `+33 ${n[0]} ${n.slice(1).replace(/(\d{2})(?=\d)/g, '$1 ')}`
}
/** Téléphone facultatif : vide ou numéro français valide (enregistré au format +33). */
export const zTelephone = z
  .string()
  .trim()
  .max(25)
  .optional()
  .transform((t, ctx) => {
    if (!t) return undefined
    const n = normaliserTelephone(t)
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Numéro de téléphone invalide : 9 chiffres après +33 (ex. 6 12 34 56 78).' })
      return z.NEVER
    }
    return n
  })

export const zEmail = z.string().trim().toLowerCase().email('Adresse e-mail invalide').max(255)

export const schemaInscription = z.object({
  nomStructure: texte(150),
  secteur: z.enum(SECTEURS as [string, ...string[]]),
  adresse: texte(255),
  contactNom: texte(100),
  contactTelephone: zTelephone,
  email: zEmail,
  motDePasse: zMotDePasse,
  rgpd: z.literal(true),
  altcha: z.string().min(10, 'Vérification anti-robot manquante'),
})

/** Mot de passe oublié : adresse du compte (la réponse est la même que le compte existe ou non). */
export const schemaMotDePasseOublie = z.object({ email: zEmail })
/** Nouveau mot de passe choisi depuis le lien reçu par mail. */
export const schemaReinitialisation = z.object({ jeton: z.string().trim().regex(/^[A-Za-z0-9_-]{32,64}$/, 'Lien invalide'), motDePasse: zMotDePasse })

/** « Mon compte » : données modifiables par chacun (structure et secteur : partenaires seulement). */
export const schemaMonCompte = z.object({
  nom: texte(100),
  email: zEmail,
  nomStructure: z.string().trim().max(150).optional(),
  secteur: z.string().trim().max(100).optional(),
  adresse: z.string().trim().max(255).optional(),
  contactTelephone: zTelephone,
  /** Obligatoire pour changer d'adresse e-mail. */
  motDePasseActuel: z.string().max(200).optional(),
})
/** Demande de suppression de son compte : le mot de passe est redemandé, puis un mail de confirmation part. */
export const schemaDemandeSuppression = z.object({ motDePasse: z.string().min(1, 'Mot de passe obligatoire').max(200) })
/** Lien du mail de confirmation : jeton signé (voir api/src/services/suppressionCompte.ts). */
export const schemaConfirmationSuppression = z.object({ jeton: z.string().min(10).max(1000) })
/** Suppression du compte d'un partenaire par un agent : motif obligatoire, envoyé au partenaire. */
export const schemaSuppressionPartenaire = z.object({ motif: z.string().trim().min(5, 'Motif de 5 caractères minimum.').max(500) })

export const schemaChangementMotDePasse = z.object({ motDePasseActuel: z.string().min(1, 'Mot de passe actuel obligatoire').max(200), nouveau: zMotDePasse })

/**
 * Compte créé ou modifié par un agent (page « Comptes ») : agent de la mairie ou partenaire. Sans mot de
 * passe, la personne reçoit un lien par mail pour choisir le sien.
 */
export const schemaCompteAdmin = z
  .object({
    role: z.enum(['AGENT', 'PARTENAIRE']),
    nom: texte(100),
    email: zEmail,
    statut: z.enum(['EN_ATTENTE', 'VERIFIE', 'REFUSE', 'SUSPENDU']).default('VERIFIE'),
    motif: z.string().trim().max(500).optional(),
    nomStructure: z.string().trim().max(150).optional(),
    secteur: z.string().trim().max(100).optional(),
    adresse: z.string().trim().max(255).optional(),
    contactTelephone: zTelephone,
    motDePasse: z.union([zMotDePasse, z.literal('')]).optional(),
  })
  .refine((c) => c.role === 'AGENT' || (c.nomStructure && c.secteur && c.adresse), { message: 'Structure, secteur et adresse obligatoires pour un partenaire', path: ['nomStructure'] })

/** Décision d'un agent sur un spectacle proposé par un partenaire. */
export const schemaValidationLieu = z
  .object({ decision: z.enum(['VALIDE', 'REFUSE']), motif: z.string().trim().max(500).optional() })
  .refine((d) => d.decision === 'VALIDE' || (d.motif && d.motif.length >= 5), { message: 'Un motif est obligatoire pour refuser (5 caractères minimum).', path: ['motif'] })

export const schemaConnexion = z.object({
  email: zEmail,
  motDePasse: z.string().min(1).max(200),
})

/** Code de connexion à 6 chiffres reçu par mail (agents). */
export const schemaCodeConnexion = z.object({ code: z.string().trim().regex(/^\d{6}$/, '6 chiffres attendus') })

export const schemaDecisionCompte = z.object({
  statut: z.enum(['VERIFIE', 'REFUSE', 'SUSPENDU']),
  motif: z.string().trim().max(500).optional(),
})

export const schemaLieu = z.object({
  nom: texte(150),
  nomCourt: texte(20),
  categorie: z.object({ fr: texte(80), en: z.string().max(80).default(''), de: z.string().max(80).default('') }),
  adresse: texte(255),
  description: zTexte3,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  rayonM: z.number().int().min(20).max(500),
  visuelId: zId.nullable().optional(),
  accesLibre: z.boolean(),
  actif: z.boolean(),
})

export const schemaScore = z.object({
  equipeDomicile: texte(30),
  equipeExterieur: texte(30),
  scoreDomicile: z.number().int().min(0).max(99),
  scoreExterieur: z.number().int().min(0).max(99),
  competition: z.string().trim().max(80),
  minute: z.string().trim().max(40),
})

export const schemaZone = z.object({
  nom: texte(150),
  adresse: texte(255),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  format: z.enum(['A4', 'A3', 'A2', 'A1', 'A0']),
  regles: z.string().trim().max(5000).default(''),
  active: z.boolean(),
})

/** Refus d'un emplacement d'affichage proposé par un partenaire : motif obligatoire. */
export const schemaRefusZone = z.object({ motif: z.string().trim().min(5, 'Motif de 5 caractères minimum.').max(500) })

const angle = z.number().min(-180).max(180)
export const schemaReglages3D = z.object({
  rotation: z.object({ x: angle, y: angle, z: angle }),
  ancrage: z.enum(['sol', 'centre']),
  hauteur: z.number().min(-1).max(1),
  vitesse: z.number().min(0.1).max(4),
  luminosite: z.number().min(0.1).max(4),
  // Animations du modèle désactivées quand elles sont fusionnées (indices des animations du fichier).
  clipsInactifs: z.array(z.number().int().min(0).max(65535)).max(1000).optional(),
})

const metresAffiche = z.number().min(-RAYON_AFFICHE_M).max(RAYON_AFFICHE_M)

export const schemaReglageAffiche = z.object({
  position: z.enum(['devant', 'dessus']),
  taille: z.number().min(0.3).max(5),
  // Déplacement autour de l'affiche, dans le rayon de 3 m (BNF-05) ; 1 cm de tolérance pour les arrondis.
  decalage: z
    .object({ x: metresAffiche, y: metresAffiche, z: metresAffiche })
    .refine((d) => Math.hypot(d.x, d.y, d.z) <= RAYON_AFFICHE_M + 0.01, { message: `Le modèle doit rester à ${RAYON_AFFICHE_M} m au plus de l’affiche.` })
    .optional(),
})

export const schemaOptimisation = z.object({
  textureMaxPx: z.union([z.literal(256), z.literal(512), z.literal(1024), z.literal(2048), z.literal(4096)]).nullable(),
  webp: z.boolean(),
  simplification: z.number().min(0).max(0.9),
  compression: z.boolean(),
})

/** Studio d'assemblage : plusieurs modèles 3D, chacun à sa place, réunis en un seul GLB. */
export const schemaAssemblage = z
  .object({
    nom: texte(120),
    usage: z.enum(['AFFICHE', 'LIEU']),
    elements: z
      .array(z.object({ fichierId: zId, matrice: z.array(z.number().finite()).length(16) }))
      .min(1, 'Ajoutez un modèle.')
      .max(12, 'Douze modèles au plus.'),
    /** Modèle modifié sur place (ses animations le gardent) ; absent : une copie est créée. */
    remplacerId: zId.optional(),
  })
  .refine((d) => d.remplacerId || d.elements.length >= 2, { message: 'Ajoutez au moins deux modèles.', path: ['elements'] })

/** Dossier de rangement d'un fichier ; vide ou null : hors dossier. */
export const schemaDossier = z.object({ dossier: z.string().trim().max(80).nullable().transform((d) => d || null) })

/** Atelier d'un modèle 3D : « modèle affiche » (atelier affiche) ou « modèle spectacle » (atelier spectacle). */
export const schemaUsageModele = z.object({ usage: z.enum(['AFFICHE', 'LIEU']) })

export const schemaPlacementGps = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  hauteurM: z.number().min(0).max(300),
  orientationDeg: z.number().int().min(0).max(359).nullable().optional(),
  tailleM: z.number().min(0.5).max(200),
})

export const schemaAnimation = z
  .object({
    titre: texte(120),
    type: z.enum(['AFFICHE', 'LIEU']),
    lieuId: zId.nullable().optional(),
    modeleId: zId,
    sonId: zId.nullable().optional(),
    clipIndice: z.number().int().min(0).nullable().optional(),
    lecture: z.enum(['BOUCLE', 'UNE_FOIS']).default('BOUCLE'),
    declencheur: z.enum(['AFFICHE', 'MONUMENT', 'MANUEL']),
    dureeS: z.number().int().min(5).max(1800),
    debut: zDate,
    fin: zDate.nullable().optional(),
    // Transcription du son (BNF-11) : obligatoire en français seulement si l'animation a un son.
    transcription: z.object({ fr: z.string().trim().max(5000).default(''), en: z.string().max(5000).default(''), de: z.string().max(5000).default('') }),
    placement: schemaPlacementGps.nullable().optional(),
    reglageAffiche: schemaReglageAffiche.nullable().optional(),
    publier: z.boolean().default(false),
  })
  .refine((a) => a.type === 'AFFICHE' || a.lieuId, { message: 'Une animation de lieu doit avoir un lieu', path: ['lieuId'] })
  .refine((a) => (a.type === 'AFFICHE') === (a.declencheur === 'AFFICHE'), { message: 'Déclencheur incompatible avec le type', path: ['declencheur'] })
  .refine((a) => !a.fin || a.fin > a.debut, { message: 'La fin doit suivre la sortie', path: ['fin'] })
  .refine((a) => !a.sonId || a.transcription.fr.length > 0, { message: 'Transcription française du son obligatoire', path: ['transcription', 'fr'] })

export const schemaPlacementQr = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    taille: z.number().min(0.05).max(0.4),
    fond: z.boolean(),
    mention: z.boolean(),
  })
  .refine((q) => q.x <= 1 - q.taille + 1e-9, { message: 'Le QR code dépasse de l’affiche', path: ['x'] })

export const schemaAffiche = z
  .object({
    imageId: zId,
    animationAfficheId: zId,
    /** Lieu promu (obligatoire) et, facultativement, une animation de ce lieu. */
    lieuId: zId,
    animationLieuId: zId.nullable().optional(),
    nom: texte(60),
    accroche: z.string().trim().max(40).default(''),
    texte: texteLibre(300).pipe(z.string().min(1, 'Champ obligatoire')).transform((s) => s.replace(/https?:\/\/\S+/g, '')),
    format: z.enum(['A4', 'A3', 'A2', 'A1', 'A0']),
    qr: schemaPlacementQr,
    debut: zDate,
    fin: zDate,
  })
  .refine((a) => a.fin > a.debut, { message: 'La fin doit suivre la sortie', path: ['fin'] })

export const schemaZoneAffiche = z.object({ zoneId: zId.nullable(), refusProposition: z.boolean().default(false) })

export const schemaSignalement = z
  .object({
    afficheId: zId.optional(),
    animationId: zId.optional(),
    motif: z.enum(MOTIFS_SIGNALEMENT),
    commentaire: texteLibre(COMMENTAIRE_MAX).default(''),
    altcha: z.string().min(10, 'Vérification anti-robot manquante'),
  })
  .refine((s) => !!s.afficheId !== !!s.animationId, { message: 'Un seul contenu doit être visé' })
  .refine((s) => s.motif !== 'AUTRE' || s.commentaire.length > 0, { message: 'Commentaire obligatoire pour « Autre »', path: ['commentaire'] })

export const schemaDecision = z.object({
  action: z.enum(['MAINTENIR', 'SUSPENDRE', 'SUPPRIMER', 'REACTIVER']),
  motif: z.string().trim().min(5, 'Motif obligatoire (5 caractères minimum)').max(500),
  signalementIds: z.array(zId).default([]),
})

export const schemaReponseDecision = z.object({ reponse: texte(1000), reexamen: z.boolean() })
export const schemaClotureReexamen = z.object({ conclusion: z.string().trim().min(5).max(500), lever: z.boolean() })

export const schemaStatistique = z.object({
  type: z.enum(['SCAN', 'LANCEMENT']),
  afficheId: zId.optional(),
  animationId: zId.optional(),
  declencheur: z.enum(['AFFICHE', 'MONUMENT', 'MANUEL']).optional(),
})

export type Inscription = z.infer<typeof schemaInscription>
export type DonneesAnimation = z.infer<typeof schemaAnimation>
export type DonneesAffiche = z.infer<typeof schemaAffiche>
export type DonneesLieu = z.infer<typeof schemaLieu>
