// Modules « affiches » et « zones » : affiche importée + QR code unique généré par le serveur,
// 4 conditions de publication, zone proposée/attribuée, export PDF (BF-31, BF-37 à BF-42, BNF-16).
import { Router } from 'express'
import type { Prisma } from '../../generated/prisma/client.js'
import { QR_MIN_CM, qrImprimeCm } from '../../../src/commun/impression.js'
import { schemaAffiche, schemaRefusZone, schemaZone, schemaZoneAffiche, zId, type DonneesAffiche } from '../../../src/commun/schemas.js'
import { depuisLocal } from '../dates.js'
import { prisma } from '../db.js'
import { conflit, ErreurApi, interdit, introuvable } from '../erreurs.js'
import { auteur, exigerConnexion, exigerRole, valider, verifierProprietaire, type Utilisateur } from '../middlewares/index.js'
import { journaliser } from '../services/journal.js'
import { lienApplication, notifierAgents, notifierCompte } from '../services/notifications.js'
import { conditionsAffiche, publiable } from '../services/regles.js'
import { chargerProprietaires, compterStatistiques, serialiserAffiche, serialiserZone } from '../services/serialiser.js'
import { genererPdfAffiche, origineQr } from '../traitements/genererPDF.js'
import { filtreProprietaire, genererCodeQr, idParam, verifierPeutCreer } from './outils.js'

export const routesAffiches = Router()
export const routesZones = Router()
routesAffiches.use(exigerConnexion)
routesZones.use(exigerConnexion)

/** QR code d'une affiche enregistrée : au moins 3 cm une fois imprimé (409 sinon, à la publication et à l'export). */
function verifierQrImprime(a: { format: string; qr_taille: unknown; fichier: { largeur_px: number | null; hauteur_px: number | null } }) {
  const cm = qrImprimeCm(Number(a.qr_taille), a.format, a.fichier.largeur_px ?? undefined, a.fichier.hauteur_px ?? undefined)
  if (cm < QR_MIN_CM - 0.005) throw conflit(`QR code trop petit (${cm.toFixed(1).replace('.', ',')} cm en ${a.format}) : agrandissez-le à ${QR_MIN_CM} cm minimum.`)
}

/**
 * Audit technique du 01/12 : un agent ne modifie ni ne supprime l'affiche d'un partenaire. Il la consulte
 * et, si besoin, la dépublie en donnant le motif (décision de modération, le partenaire est prévenu).
 */
async function verifierPasAffichePartenaire(u: Utilisateur, proprietaireId: number) {
  if (u.role !== 'AGENT' || proprietaireId === u.compteId) return
  const c = await prisma.compte.findUnique({ where: { id: proprietaireId }, select: { role: true } })
  if (c?.role === 'PARTENAIRE') throw interdit('Affiche d’un partenaire : elle ne se modifie pas depuis la mairie. Dépubliez-la en donnant le motif.')
}

async function repondre(id: number) {
  const [a, proprio, scans, conditions] = await Promise.all([
    prisma.affiche.findUniqueOrThrow({ where: { id }, include: { fichier: true } }),
    chargerProprietaires(),
    compterStatistiques('SCAN', 'affiche_id'),
    conditionsAffiche(id),
  ])
  return serialiserAffiche(a, proprio, scans.get(id) ?? 0, conditions ?? undefined)
}

/** Vérifie que l'image et les animations peuvent être utilisées par l'éditeur. */
async function preparer(u: Utilisateur, d: DonneesAffiche) {
  const image = await prisma.fichier.findUnique({ where: { id: d.imageId } })
  if (!image || image.type !== 'IMAGE') throw new ErreurApi(400, 'Fichier d’affiche introuvable.')
  if (u.role !== 'AGENT' && image.proprietaire_id !== u.compteId) throw interdit('Ce fichier appartient à un autre compte.')
  // QR code trop petit : refusé dès l'enregistrement (et pas seulement à la publication), avec la
  // même mesure que le PDF imprimé (fraction de la largeur de l'image ajustée dans la page).
  const qrCm = qrImprimeCm(d.qr.taille, d.format, image.largeur_px ?? undefined, image.hauteur_px ?? undefined)
  if (qrCm < QR_MIN_CM - 0.005)
    throw new ErreurApi(400, `QR code trop petit : ${qrCm.toFixed(1).replace('.', ',')} cm une fois imprimé en ${d.format}, ${QR_MIN_CM} cm minimum pour être scanné facilement.`)
  const [animAffiche, animLieu, lieu] = await Promise.all([
    prisma.animation.findUnique({ where: { id: d.animationAfficheId } }),
    d.animationLieuId ? prisma.animation.findUnique({ where: { id: d.animationLieuId } }) : null,
    prisma.lieu.findUnique({ where: { id: d.lieuId } }),
  ])
  if (!animAffiche) throw new ErreurApi(400, 'Animation de l’affiche introuvable.')
  if (u.role !== 'AGENT' && animAffiche.proprietaire_id !== u.compteId && animAffiche.type !== 'LIEU') throw interdit('Cette animation appartient à un autre partenaire.')
  if (!lieu) throw new ErreurApi(400, 'Lieu promu introuvable.')
  // Un partenaire place son affiche sur un lieu validé, ou sur un lieu qu'il propose lui-même.
  if (u.role !== 'AGENT' && lieu.validation !== 'VALIDE' && lieu.proprietaire_id !== u.compteId) throw interdit('Ce lieu n’est pas encore validé par la mairie.')
  if (d.animationLieuId && (!animLieu || animLieu.type !== 'LIEU' || animLieu.lieu_id !== d.lieuId))
    throw new ErreurApi(400, 'Le spectacle mis en avant doit être une animation du lieu promu.')
  return {
    image_id: d.imageId,
    animation_affiche_id: d.animationAfficheId,
    lieu_id: d.lieuId,
    animation_lieu_id: d.animationLieuId ?? null,
    nom: d.nom,
    accroche: d.accroche || null,
    texte: d.texte,
    format: d.format,
    qr_x: d.qr.x,
    qr_y: d.qr.y,
    qr_taille: d.qr.taille,
    qr_fond: d.qr.fond,
    qr_mention: d.qr.mention,
    debut: depuisLocal(d.debut),
    fin: depuisLocal(d.fin),
  }
}

/**
 * Animation propre à l'affiche (type AFFICHE, du même compte, utilisée par cette seule affiche) : elle
 * suit les dates de l'affiche. Sans cela, avancer la sortie d'une affiche à aujourd'hui laissait son
 * animation à l'ancienne date et le QR code affichait « animation indisponible ».
 */
async function synchroniserAnimationDediee(tx: Prisma.TransactionClient, afficheId: number, proprietaireId: number, d: { animation_affiche_id: number; debut: Date; fin: Date }) {
  const anim = await tx.animation.findUnique({ where: { id: d.animation_affiche_id } })
  if (!anim || anim.type !== 'AFFICHE' || anim.proprietaire_id !== proprietaireId) return
  const autres = await tx.affiche.count({ where: { animation_affiche_id: anim.id, id: { not: afficheId } } })
  if (autres > 0) return
  if (anim.debut.getTime() === d.debut.getTime() && anim.fin?.getTime() === d.fin.getTime()) return
  await tx.animation.update({ where: { id: anim.id }, data: { debut: d.debut, fin: d.fin } })
}

routesAffiches.get('/', async (req, res) => {
  const [liste, proprio, scans] = await Promise.all([
    prisma.affiche.findMany({ where: filtreProprietaire(req.utilisateur!), include: { fichier: true }, orderBy: { modifie_le: 'desc' } }),
    chargerProprietaires(),
    compterStatistiques('SCAN', 'affiche_id'),
  ])
  // Les 4 conditions de publication accompagnent chaque affiche (indicateurs de la liste et de l'éditeur).
  const conditions = await Promise.all(liste.map((a) => conditionsAffiche(a.id)))
  res.json(liste.map((a, i) => serialiserAffiche(a, proprio, scans.get(a.id) ?? 0, conditions[i] ?? undefined)))
})

/** Conditions de publication d'une affiche (affichées à l'étape « Validation »). */
routesAffiches.get('/:id/conditions', async (req, res) => {
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) } })
  if (!a) throw introuvable('Affiche introuvable.')
  verifierProprietaire(req, a.proprietaire_id)
  const c = (await conditionsAffiche(a.id))!
  res.json({ ...c, publiable: publiable(c) })
})

/** Création : le serveur génère le code du QR code (128 bits) ; l'éditeur ne saisit jamais de lien. */
routesAffiches.post('/', valider(schemaAffiche), async (req, res) => {
  const u = req.utilisateur!
  await verifierPeutCreer(u)
  const donnees = await preparer(u, req.body as DonneesAffiche)
  const a = await prisma.$transaction(async (tx) => {
    const cree = await tx.affiche.create({ data: { ...donnees, proprietaire_id: u.compteId, code_qr: genererCodeQr(), statut: 'BROUILLON' } })
    await synchroniserAnimationDediee(tx, cree.id, u.compteId, donnees)
    await journaliser(auteur(req), 'CREATION', 'Affiche', cree.id, cree.nom, undefined, tx)
    return cree
  })
  res.status(201).json(await repondre(a.id))
})

routesAffiches.patch('/:id', valider(schemaAffiche), async (req, res) => {
  const u = req.utilisateur!
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) } })
  if (!a) throw introuvable('Affiche introuvable.')
  verifierProprietaire(req, a.proprietaire_id)
  await verifierPasAffichePartenaire(u, a.proprietaire_id)
  if ((a.statut === 'SUSPENDUE' || a.statut === 'RETIREE') && u.role !== 'AGENT') throw interdit('Contenu suspendu ou retiré par la mairie.')
  const donnees = await preparer(u, req.body as DonneesAffiche)
  await prisma.$transaction(async (tx) => {
    await tx.affiche.update({ where: { id: a.id }, data: { ...donnees, modifie_le: new Date(), chemin_pdf: null } })
    await synchroniserAnimationDediee(tx, a.id, a.proprietaire_id, donnees)
    await journaliser(auteur(req), 'MODIFICATION', 'Affiche', a.id, donnees.nom, a.image_id !== donnees.image_id ? { fichier: 'remplacé, contrôle relancé' } : undefined, tx)
  })
  res.json(await repondre(a.id))
})

/** Publication sans validation humaine préalable, seulement si les 4 conditions sont réunies (BF-41, BF-42). */
routesAffiches.post('/:id/publier', async (req, res) => {
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) }, include: { fichier: true } })
  if (!a) throw introuvable('Affiche introuvable.')
  verifierProprietaire(req, a.proprietaire_id)
  const c = (await conditionsAffiche(a.id))!
  if (!publiable(c)) throw conflit('Les 4 conditions de publication ne sont pas réunies.', c)
  verifierQrImprime(a)
  if (a.statut === 'SUSPENDUE' || a.statut === 'RETIREE') throw conflit('Contenu suspendu ou retiré par la mairie.')
  const lieu = await prisma.lieu.findUnique({ where: { id: a.lieu_id }, select: { nom: true, validation: true } })
  if (lieu && lieu.validation !== 'VALIDE') throw conflit(`Le lieu « ${lieu.nom} » attend la validation de la mairie : proposez-le, puis publiez l’affiche une fois le lieu validé.`)
  await prisma.$transaction(async (tx) => {
    await tx.affiche.update({ where: { id: a.id }, data: { statut: 'PUBLIEE', modifie_le: new Date() } })
    // L'animation propre à l'affiche, restée en brouillon, est activée avec elle (sinon le QR code la refuse).
    await tx.animation.updateMany({
      where: { id: a.animation_affiche_id, type: 'AFFICHE', proprietaire_id: a.proprietaire_id, statut: 'BROUILLON' },
      data: { statut: 'PUBLIEE', modifie_le: new Date() },
    })
    await journaliser(auteur(req), 'PUBLICATION', 'Affiche', a.id, a.nom, undefined, tx)
  })
  res.json(await repondre(a.id))
})

/** Le partenaire propose une zone ; la mairie l'accepte ou la refuse (BF-40). */
routesAffiches.post('/:id/zone-proposee', exigerRole('PARTENAIRE'), async (req, res) => {
  const zoneId = zId.parse(req.body?.zoneId)
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) } })
  if (!a) throw introuvable('Affiche introuvable.')
  verifierProprietaire(req, a.proprietaire_id)
  const z = await prisma.zone_affichage.findUnique({ where: { id: zoneId } })
  // Zone ouverte, ou emplacement que ce partenaire vient de proposer (en attente de validation).
  if (!z || (!z.active && z.propose_par_id !== req.utilisateur!.compteId)) throw new ErreurApi(400, 'Zone inconnue ou inactive.')
  await prisma.$transaction(async (tx) => {
    await tx.affiche.update({ where: { id: a.id }, data: { zone_proposee_id: zoneId } })
    await journaliser(auteur(req), 'ZONE_PROPOSEE', 'Affiche', a.id, a.nom, { zone: z.nom }, tx)
  })
  notifierAgents(`Zone proposée pour « ${a.nom} »`, `${req.utilisateur!.structure} propose la zone « ${z.nom} ».`)
  res.json(await repondre(a.id))
})

/** Attribution de la zone par un agent, ou refus de la zone proposée (BF-40, BNF-16). */
routesAffiches.put('/:id/zone', exigerRole('AGENT'), valider(schemaZoneAffiche), async (req, res) => {
  const { zoneId, refusProposition } = req.body as { zoneId: number | null; refusProposition: boolean }
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) } })
  if (!a) throw introuvable('Affiche introuvable.')
  const z = zoneId ? await prisma.zone_affichage.findUnique({ where: { id: zoneId } }) : null
  if (zoneId && (!z || !z.active)) throw new ErreurApi(400, 'Zone inconnue ou inactive.')
  await prisma.$transaction(async (tx) => {
    await tx.affiche.update({
      where: { id: a.id },
      data: refusProposition ? { zone_proposee_id: null } : { zone_id: zoneId, zone_proposee_id: null, chemin_pdf: null },
    })
    await journaliser(auteur(req), refusProposition ? 'ZONE_PROPOSEE_REFUSEE' : 'ZONE_ATTRIBUEE', 'Affiche', a.id, a.nom, z ? { zone: z.nom } : undefined, tx)
  })
  notifierCompte(
    a.proprietaire_id,
    `Zone d’affichage : « ${a.nom} »`,
    refusProposition ? 'La mairie a refusé la zone proposée.' : z ? `La mairie a attribué la zone « ${z.nom} » à votre affiche.` : 'La zone de votre affiche a été retirée.',
  )
  res.json(await repondre(a.id))
})

/** Export PDF prêt à imprimer, refusé (409) tant que les 4 conditions ne sont pas réunies. */
routesAffiches.get('/:id/pdf', async (req, res) => {
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) }, include: { fichier: true } })
  if (!a) throw introuvable('Affiche introuvable.')
  verifierProprietaire(req, a.proprietaire_id)
  const c = (await conditionsAffiche(a.id))!
  if (!publiable(c)) throw conflit('Export impossible : les 4 conditions de publication ne sont pas réunies.', c)
  verifierQrImprime(a)
  const pdf = await genererPdfAffiche({
    origine: origineQr(req.headers['x-url-reseau']),
    nom: a.nom,
    codeQr: a.code_qr,
    format: a.format,
    image: { chemin: a.fichier.chemin, mime: a.fichier.type_mime, largeur: a.fichier.largeur_px ?? 1, hauteur: a.fichier.hauteur_px ?? 1 },
    qr: { x: Number(a.qr_x), y: Number(a.qr_y), taille: Number(a.qr_taille), fond: a.qr_fond, mention: a.qr_mention },
  })
  const nomFichier = a.nom.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase() || 'affiche'
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${nomFichier}-${a.format}.pdf"` }).send(Buffer.from(pdf))
})

routesAffiches.delete('/:id', async (req, res) => {
  const a = await prisma.affiche.findUnique({ where: { id: idParam(req) } })
  if (!a) throw introuvable('Affiche introuvable.')
  verifierProprietaire(req, a.proprietaire_id)
  await verifierPasAffichePartenaire(req.utilisateur!, a.proprietaire_id)
  await prisma.$transaction(async (tx) => {
    // Les signalements partent avec l'affiche (ON DELETE CASCADE) ; les décisions restent au journal.
    await tx.affiche.delete({ where: { id: a.id } })
    await journaliser(auteur(req), 'SUPPRESSION', 'Affiche', a.id, a.nom, undefined, tx)
  })
  res.status(204).end()
})

// ---------------------------------------------------------------- zones d'affichage

/** Zones : toutes pour un agent ; pour un partenaire, les zones ouvertes et les emplacements qu'il a proposés. */
routesZones.get('/', async (req, res) => {
  const u = req.utilisateur!
  const where = u.role === 'AGENT' ? {} : { OR: [{ active: true }, { propose_par_id: u.compteId }] }
  const [zones, proprio] = await Promise.all([prisma.zone_affichage.findMany({ where, orderBy: { nom: 'asc' } }), chargerProprietaires()])
  res.json(zones.map((z) => serialiserZone(z, proprio)))
})

const versZone = (d: { nom: string; adresse: string; latitude?: number | null; longitude?: number | null; format: 'A4' | 'A3' | 'A2' | 'A1' | 'A0'; regles: string; active: boolean }) => ({
  nom: d.nom,
  adresse: d.adresse,
  latitude: d.latitude ?? null,
  longitude: d.longitude ?? null,
  format_max: d.format,
  regles: d.regles || null,
  active: d.active,
})

/**
 * Création d'une zone par un agent (ouverte aussitôt), ou proposition d'un emplacement par un partenaire
 * (audit du 01/12 : « un partenaire peut lui aussi proposer un lieu pour une affiche ») : l'emplacement
 * reste fermé jusqu'à sa validation par un agent, qui est prévenu.
 */
routesZones.post('/', valider(schemaZone), async (req, res) => {
  const u = req.utilisateur!
  await verifierPeutCreer(u)
  const partenaire = u.role !== 'AGENT'
  const z = await prisma.zone_affichage.create({ data: { ...versZone(req.body), ...(partenaire ? { active: false, propose_par_id: u.compteId } : {}) } })
  await journaliser(auteur(req), partenaire ? 'ZONE_PROPOSEE_PARTENAIRE' : 'ZONE_CREEE', 'Zone', z.id, z.nom)
  if (partenaire)
    notifierAgents(`Emplacement d’affichage proposé : ${z.nom}`, `${u.structure} propose un nouvel emplacement d’affichage : « ${z.nom} » (${z.adresse}). Validez-le ou refusez-le dans les zones d’affichage.`, {
      libelle: 'Voir les zones d’affichage',
      url: lienApplication('/backoffice/affiches/zones'),
    })
  res.status(201).json(serialiserZone(z, await chargerProprietaires()))
})

/** Modification par un agent ; ouvrir un emplacement proposé par un partenaire revient à le valider (il est prévenu). */
routesZones.patch('/:id', exigerRole('AGENT'), valider(schemaZone), async (req, res) => {
  const avant = await prisma.zone_affichage.findUnique({ where: { id: idParam(req) } })
  if (!avant) throw introuvable('Zone introuvable.')
  const donnees = versZone(req.body)
  const validee = !!avant.propose_par_id && donnees.active
  const z = await prisma.zone_affichage.update({ where: { id: avant.id }, data: { ...donnees, ...(validee ? { propose_par_id: null } : {}) } })
  await journaliser(auteur(req), validee ? 'ZONE_VALIDEE' : 'ZONE_MAJ', 'Zone', z.id, z.nom)
  if (validee && avant.propose_par_id)
    notifierCompte(avant.propose_par_id, `Emplacement validé : « ${z.nom} »`, `La mairie a validé l’emplacement d’affichage « ${z.nom} » que vous avez proposé. Vos affiches qui l’ont demandé attendent maintenant son attribution.`)
  res.json(serialiserZone(z, await chargerProprietaires()))
})

/** Refus d'un emplacement proposé par un partenaire, avec un motif : il est supprimé et le partenaire prévenu. */
routesZones.post('/:id/refus', exigerRole('AGENT'), valider(schemaRefusZone), async (req, res) => {
  const { motif } = req.body as { motif: string }
  const z = await prisma.zone_affichage.findUnique({ where: { id: idParam(req) } })
  if (!z) throw introuvable('Zone introuvable.')
  if (!z.propose_par_id) throw new ErreurApi(400, 'Cette zone n’a pas été proposée par un partenaire.')
  if (await prisma.affiche.count({ where: { zone_id: z.id } })) throw conflit('Une affiche est déjà collée à cet emplacement : fermez-le plutôt.')
  await prisma.$transaction(async (tx) => {
    await tx.affiche.updateMany({ where: { zone_proposee_id: z.id }, data: { zone_proposee_id: null } })
    await tx.zone_affichage.delete({ where: { id: z.id } })
    await journaliser(auteur(req), 'ZONE_REFUSEE', 'Zone', z.id, z.nom, { motif }, tx)
  })
  notifierCompte(
    z.propose_par_id,
    `Emplacement refusé : « ${z.nom} »`,
    `La mairie n’a pas retenu l’emplacement d’affichage « ${z.nom} » que vous avez proposé.\nMotif : ${motif}\n\nChoisissez un autre emplacement pour vos affiches.`,
  )
  res.status(204).end()
})

/**
 * Suppression d'une zone d'affichage par un agent. Refusée (409) tant qu'une affiche y est collée : on
 * change d'abord sa zone, ou l'on désactive la zone. Les simples demandes de partenaires sont retirées.
 */
routesZones.delete('/:id', exigerRole('AGENT'), async (req, res) => {
  const z = await prisma.zone_affichage.findUnique({ where: { id: idParam(req) } })
  if (!z) throw introuvable('Zone introuvable.')
  const collees = await prisma.affiche.findMany({ where: { zone_id: z.id }, select: { nom: true } })
  if (collees.length)
    throw conflit(
      `${collees.length > 1 ? 'Les affiches' : 'L’affiche'} ${collees.map((a) => `« ${a.nom} »`).join(', ')} ${collees.length > 1 ? 'sont collées' : 'est collée'} ici : attribuez-leur une autre zone, ou désactivez plutôt cette zone.`,
    )
  await prisma.$transaction(async (tx) => {
    // Demandes de partenaires sur cette zone : retirées (clé étrangère ON DELETE SET NULL, faite ici explicitement).
    await tx.affiche.updateMany({ where: { zone_proposee_id: z.id }, data: { zone_proposee_id: null } })
    await tx.zone_affichage.delete({ where: { id: z.id } })
    await journaliser(auteur(req), 'SUPPRESSION', 'Zone', z.id, z.nom, undefined, tx)
  })
  res.status(204).end()
})
