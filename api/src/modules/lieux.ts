// Module « lieux » : lieux (spectacles), fiches FR/EN/DE, rayon, visuel et score du match.
// Un nouveau lieu s'ajoute sans modifier le code (BF-24, BF-27, BF-52, BNF-13).
// Audit du 01/12 : un partenaire peut créer un spectacle (lieu, points GPS, animation 3D) mais seulement
// le proposer ; un agent le valide (il apparaît alors sur la carte) ou le refuse avec un motif.
import { Router } from 'express'
import type { z } from 'zod'
import { schemaLieu, schemaScore, schemaValidationLieu, type DonneesLieu } from '../../../src/commun/schemas.js'
import { prisma } from '../db.js'
import { ErreurApi, interdit, introuvable } from '../erreurs.js'
import { auteur, exigerConnexion, exigerRole, valider, verifierProprietaire, type Utilisateur } from '../middlewares/index.js'
import { journaliser } from '../services/journal.js'
import { lienApplication, notifierAgents, notifierCompte } from '../services/notifications.js'
import { serialiserLieu } from '../services/serialiser.js'
import { idParam, verifierPeutCreer } from './outils.js'

export const routesLieux = Router()
routesLieux.use(exigerConnexion)
const inclus = { fichier: true, compte: { select: { partenaire: { select: { id: true, nom_structure: true } } } } } as const

const versLieu = (d: DonneesLieu) => ({
  nom: d.nom,
  nom_court: d.nomCourt,
  categorie_fr: d.categorie.fr,
  categorie_en: d.categorie.en || null,
  categorie_de: d.categorie.de || null,
  adresse: d.adresse,
  description_fr: d.description.fr,
  description_en: d.description.en || null,
  description_de: d.description.de || null,
  latitude: d.latitude,
  longitude: d.longitude,
  rayon_m: d.rayonM,
  visuel_id: d.visuelId ?? null,
  acces_libre: d.accesLibre,
  actif: d.actif,
})

async function verifierVisuel(u: Utilisateur, id?: number | null) {
  if (!id) return
  const f = await prisma.fichier.findUnique({ where: { id } })
  if (!f || f.type !== 'IMAGE') throw new ErreurApi(400, 'Visuel introuvable.')
  if (u.role !== 'AGENT' && f.proprietaire_id !== u.compteId) throw interdit('Ce visuel appartient à un autre compte.')
}

/**
 * Un partenaire modifie son spectacle : il redevient un brouillon masqué (et ses animations ne sont plus
 * diffusées) jusqu'à sa prochaine proposition et sa validation par la mairie.
 */
export async function repasserEnBrouillon(lieuId: number) {
  await prisma.$transaction([
    prisma.lieu.update({ where: { id: lieuId }, data: { validation: 'BROUILLON', actif: false } }),
    prisma.animation.updateMany({ where: { lieu_id: lieuId, statut: 'PUBLIEE' }, data: { statut: 'BROUILLON' } }),
  ])
}

/** Lieux : tous pour un agent ; pour un partenaire, les lieux validés et ses propres propositions. */
routesLieux.get('/', async (req, res) => {
  const u = req.utilisateur!
  const where = u.role === 'AGENT' ? {} : { OR: [{ validation: 'VALIDE' as const }, { proprietaire_id: u.compteId }] }
  res.json((await prisma.lieu.findMany({ where, include: inclus, orderBy: { nom: 'asc' } })).map(serialiserLieu))
})

/** Création : publiée directement par un agent ; brouillon masqué pour un partenaire (à proposer). */
routesLieux.post('/', valider(schemaLieu), async (req, res) => {
  const u = req.utilisateur!
  await verifierPeutCreer(u)
  await verifierVisuel(u, req.body.visuelId)
  const partenaire = u.role !== 'AGENT'
  const l = await prisma.lieu.create({
    data: { ...versLieu(req.body), ...(partenaire ? { proprietaire_id: u.compteId, validation: 'BROUILLON' as const, actif: false } : {}) },
    include: inclus,
  })
  await journaliser(auteur(req), 'LIEU_CREE', 'Lieu', l.id, l.nom)
  res.status(201).json(serialiserLieu(l))
})

routesLieux.patch('/:id', valider(schemaLieu), async (req, res) => {
  const u = req.utilisateur!
  const existant = await prisma.lieu.findUnique({ where: { id: idParam(req) } })
  if (!existant) throw introuvable('Spectacle introuvable.')
  if (u.role !== 'AGENT') {
    if (existant.proprietaire_id !== u.compteId) throw interdit('Ce spectacle appartient à la mairie ou à un autre partenaire.')
  }
  await verifierVisuel(u, req.body.visuelId)
  const donnees = versLieu(req.body)
  // Partenaire : toute modification renvoie le spectacle en brouillon (à proposer de nouveau).
  // Agent : rendre visible un spectacle proposé revient à le valider.
  const validation = u.role !== 'AGENT' ? { validation: 'BROUILLON' as const, actif: false } : donnees.actif && existant.validation !== 'VALIDE' ? { validation: 'VALIDE' as const, motif_validation: null } : {}
  const l = await prisma.lieu.update({ where: { id: existant.id }, data: { ...donnees, ...validation, modifie_le: new Date() }, include: inclus })
  if (u.role !== 'AGENT' && existant.validation !== 'BROUILLON') await repasserEnBrouillon(l.id)
  await journaliser(auteur(req), 'LIEU_MAJ', 'Lieu', l.id, l.nom)
  res.json(serialiserLieu(await prisma.lieu.findUniqueOrThrow({ where: { id: l.id }, include: inclus })))
})

/** Un partenaire propose son spectacle à la mairie : les agents sont prévenus (mail et notification). */
routesLieux.post('/:id/proposer', exigerRole('PARTENAIRE'), async (req, res) => {
  const u = req.utilisateur!
  const l = await prisma.lieu.findUnique({ where: { id: idParam(req) } })
  if (!l) throw introuvable('Spectacle introuvable.')
  if (l.proprietaire_id !== u.compteId) throw interdit('Ce spectacle appartient à un autre compte.')
  if (l.validation === 'VALIDE') throw new ErreurApi(409, 'Ce spectacle est déjà validé par la mairie.')
  await prisma.lieu.update({ where: { id: l.id }, data: { validation: 'PROPOSE', motif_validation: null, actif: false } })
  await journaliser(auteur(req), 'SPECTACLE_PROPOSE', 'Lieu', l.id, l.nom)
  notifierAgents(`Spectacle proposé : ${l.nom}`, `${u.structure} propose le spectacle « ${l.nom} » (${l.adresse}). Vérifiez-le puis validez-le ou refusez-le.`, {
    libelle: 'Voir les spectacles à valider',
    url: lienApplication('/backoffice/lieux'),
  })
  res.json(serialiserLieu(await prisma.lieu.findUniqueOrThrow({ where: { id: l.id }, include: inclus })))
})

/**
 * Décision d'un agent sur un spectacle proposé : validé, il apparaît sur la carte et ses animations sont
 * activées (à leurs dates) ; refusé, le partenaire reçoit le motif et peut le corriger puis le reproposer.
 */
routesLieux.post('/:id/validation', exigerRole('AGENT'), valider(schemaValidationLieu), async (req, res) => {
  const { decision, motif } = req.body as z.infer<typeof schemaValidationLieu>
  const l = await prisma.lieu.findUnique({ where: { id: idParam(req) } })
  if (!l) throw introuvable('Spectacle introuvable.')
  if (!l.proprietaire_id) throw new ErreurApi(400, 'Ce spectacle a été créé par la mairie : il n’a pas à être validé.')
  await prisma.$transaction(async (tx) => {
    if (decision === 'VALIDE') {
      await tx.lieu.update({ where: { id: l.id }, data: { validation: 'VALIDE', motif_validation: null, actif: true, modifie_le: new Date() } })
      await tx.animation.updateMany({ where: { lieu_id: l.id, statut: 'BROUILLON' }, data: { statut: 'PUBLIEE', modifie_le: new Date() } })
    } else await tx.lieu.update({ where: { id: l.id }, data: { validation: 'REFUSE', motif_validation: motif, actif: false } })
    await journaliser(auteur(req), decision === 'VALIDE' ? 'SPECTACLE_VALIDE' : 'SPECTACLE_REFUSE', 'Lieu', l.id, l.nom, motif ? { motif } : undefined, tx)
  })
  notifierCompte(
    l.proprietaire_id,
    decision === 'VALIDE' ? `Spectacle validé : « ${l.nom} »` : `Spectacle refusé : « ${l.nom} »`,
    decision === 'VALIDE'
      ? `La mairie a validé votre spectacle « ${l.nom} » : il est visible sur la carte des visiteurs et son animation 3D est active à ses dates.`
      : `La mairie n’a pas validé votre spectacle « ${l.nom} ».\nMotif : ${motif}\n\nVous pouvez le corriger puis le proposer de nouveau.`,
    { libelle: 'Ouvrir le spectacle', url: lienApplication(`/backoffice/lieux/${l.id}`) },
  )
  res.json(serialiserLieu(await prisma.lieu.findUniqueOrThrow({ where: { id: l.id }, include: inclus })))
})

/** Suppression refusée tant qu'une affiche ou une animation porte sur le lieu (clé étrangère RESTRICT). */
routesLieux.delete('/:id', async (req, res) => {
  const l = await prisma.lieu.findUnique({ where: { id: idParam(req) } })
  if (!l) throw introuvable('Spectacle introuvable.')
  if (req.utilisateur!.role !== 'AGENT') verifierProprietaire(req, l.proprietaire_id ?? -1)
  const affiches = await prisma.affiche.findMany({ where: { lieu_id: l.id }, select: { nom: true } })
  if (affiches.length)
    throw new ErreurApi(409, `Ce lieu est promu par ${affiches.map((x) => `l’affiche « ${x.nom} »`).join(', ')} : changez le lieu de ces affiches d’abord.`)
  const liees = await prisma.animation.findMany({ where: { lieu_id: l.id }, select: { titre: true } })
  if (liees.length)
    throw new ErreurApi(
      409,
      `Ce lieu porte ${liees.length > 1 ? 'les animations' : 'l’animation'} ${liees.map((x) => `« ${x.titre} »`).join(', ')} : ${liees.length > 1 ? 'supprimez-les ou rattachez-les' : 'supprimez-la ou rattachez-la'} à un autre lieu d’abord.`,
    )
  await prisma.lieu.delete({ where: { id: l.id } })
  await journaliser(auteur(req), 'SUPPRESSION', 'Lieu', l.id, l.nom)
  res.status(204).end()
})

/** Score du match affiché dans l'animation du lieu (BF-52). */
routesLieux.put('/:id/score', exigerRole('AGENT'), valider(schemaScore), async (req, res) => {
  const s = req.body as { equipeDomicile: string; equipeExterieur: string; scoreDomicile: number; scoreExterieur: number; competition: string; minute: string }
  const l = await prisma.lieu.update({
    where: { id: idParam(req) },
    data: {
      equipe_domicile: s.equipeDomicile,
      equipe_exterieur: s.equipeExterieur,
      score_domicile: s.scoreDomicile,
      score_exterieur: s.scoreExterieur,
      competition: s.competition || null,
      etat_match: s.minute || null,
      score_maj_le: new Date(),
    },
    include: inclus,
  })
  await journaliser(auteur(req), 'SCORE_MAJ', 'Lieu', l.id, l.nom, { score: `${s.equipeDomicile} ${s.scoreDomicile} – ${s.scoreExterieur} ${s.equipeExterieur}` })
  res.json(serialiserLieu(l))
})
