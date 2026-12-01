// Modules « statistiques » et « journal » : statistiques anonymes selon le rôle (BF-28, BF-43),
// journal horodaté consultable par les agents (BNF-17) et notifications de l'espace.
import { Router } from 'express'
import { prisma } from '../db.js'
import { introuvable } from '../erreurs.js'
import { exigerConnexion, exigerRole, type Utilisateur } from '../middlewares/index.js'
import { serialiserJournal } from '../services/serialiser.js'

export const routesSuivi = Router()
routesSuivi.use(exigerConnexion)

const jourDe = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * Statistiques sur N jours : série quotidienne (scans, lancements), totaux de la période précédente,
 * répartition par lieu, affiche, animation et déclencheur. Un partenaire ne voit que ses contenus.
 */
routesSuivi.get('/statistiques', async (req, res) => {
  const u = req.utilisateur!
  const jours = Math.min(365, Math.max(1, Number(req.query.jours ?? 30)))
  const fin = new Date()
  const debut = new Date(fin)
  debut.setDate(debut.getDate() - jours + 1)
  debut.setHours(0, 0, 0, 0)
  const debutPrecedent = new Date(debut)
  debutPrecedent.setDate(debutPrecedent.getDate() - jours)

  const filtre =
    u.role === 'AGENT' ? {} : { OR: [{ affiche: { proprietaire_id: u.compteId } }, { animation: { proprietaire_id: u.compteId } }] }
  const [lignes, precedentes, affiches, animations, lieux] = await Promise.all([
    prisma.statistique.findMany({ where: { ...filtre, heure: { gte: debut } }, select: { type: true, heure: true, affiche_id: true, animation_id: true, declencheur: true } }),
    prisma.statistique.groupBy({ by: ['type'], where: { ...filtre, heure: { gte: debutPrecedent, lt: debut } }, _count: { _all: true } }),
    prisma.affiche.findMany({ where: u.role === 'AGENT' ? {} : { proprietaire_id: u.compteId }, select: { id: true, nom: true } }),
    prisma.animation.findMany({ where: u.role === 'AGENT' ? {} : { proprietaire_id: u.compteId }, select: { id: true, titre: true, lieu_id: true } }),
    prisma.lieu.findMany({ select: { id: true, nom_court: true } }),
  ])

  const serie = new Map<string, { jour: string; scans: number; lancements: number }>()
  for (let i = 0; i < jours; i++) {
    const d = new Date(debut)
    d.setDate(d.getDate() + i)
    serie.set(jourDe(d), { jour: jourDe(d), scans: 0, lancements: 0 })
  }
  const parAffiche = new Map<number, number>()
  const parAnimation = new Map<number, number>()
  const parDeclencheur = new Map<string, number>()
  for (const l of lignes) {
    const p = serie.get(jourDe(l.heure))
    if (l.type === 'SCAN') {
      if (p) p.scans++
      if (l.affiche_id) parAffiche.set(l.affiche_id, (parAffiche.get(l.affiche_id) ?? 0) + 1)
    } else {
      if (p) p.lancements++
      if (l.animation_id) parAnimation.set(l.animation_id, (parAnimation.get(l.animation_id) ?? 0) + 1)
      if (l.declencheur) parDeclencheur.set(l.declencheur, (parDeclencheur.get(l.declencheur) ?? 0) + 1)
    }
  }
  const parLieu = new Map<number, number>()
  for (const a of animations) if (a.lieu_id) parLieu.set(a.lieu_id, (parLieu.get(a.lieu_id) ?? 0) + (parAnimation.get(a.id) ?? 0))

  res.json({
    serie: [...serie.values()],
    precedent: {
      scans: precedentes.find((p) => p.type === 'SCAN')?._count._all ?? 0,
      lancements: precedentes.find((p) => p.type === 'LANCEMENT')?._count._all ?? 0,
    },
    parAffiche: affiches.map((a) => ({ libelle: a.nom, valeur: parAffiche.get(a.id) ?? 0 })),
    parAnimation: animations.map((a) => ({ libelle: a.titre, valeur: parAnimation.get(a.id) ?? 0 })),
    parLieu: u.role === 'AGENT' ? lieux.map((l) => ({ libelle: l.nom_court, valeur: parLieu.get(l.id) ?? 0 })) : [],
    parDeclencheur: (['AFFICHE', 'MONUMENT', 'MANUEL'] as const).map((d) => ({ libelle: d, valeur: parDeclencheur.get(d) ?? 0 })),
  })
})

/** Journal des actions (agents), 1 000 dernières entrées. */
routesSuivi.get('/admin/journal', exigerRole('AGENT'), async (_req, res) => {
  res.json((await prisma.journal.findMany({ orderBy: { cree_le: 'desc' }, take: 1000 })).map(serialiserJournal))
})

/**
 * Filtre des notifications d'un compte (également envoyées par mail) : pour un agent, les nouvelles
 * demandes des partenaires et des visiteurs ; pour un partenaire, ce que la mairie ou les visiteurs ont
 * fait sur ses contenus. Ses propres actions et les notifications qu'il a supprimées sont exclues.
 */
async function filtreNotifications(u: Utilisateur) {
  const commun = { NOT: { auteur_id: u.compteId }, notification_masquee: { none: { compte_id: u.compteId } } }
  if (u.role === 'AGENT')
    return {
      ...commun,
      action: { in: ['SIGNALEMENT', 'INSCRIPTION', 'REEXAMEN_DEMANDE', 'ZONE_PROPOSEE', 'IMPORT_FICHIER', 'SPECTACLE_PROPOSE', 'REPONSE_PARTENAIRE'] },
    }
  const [affiches, animations, lieux] = await Promise.all([
    prisma.affiche.findMany({ where: { proprietaire_id: u.compteId }, select: { id: true } }),
    prisma.animation.findMany({ where: { proprietaire_id: u.compteId }, select: { id: true } }),
    prisma.lieu.findMany({ where: { proprietaire_id: u.compteId }, select: { id: true } }),
  ])
  return {
    ...commun,
    OR: [
      { objet_type: 'Affiche', objet_id: { in: affiches.map((a) => a.id) } },
      { objet_type: 'Animation', objet_id: { in: animations.map((a) => a.id) } },
      { objet_type: 'Lieu', objet_id: { in: lieux.map((l) => l.id) } },
      { objet_type: 'Compte', objet_id: u.partenaireId ?? -1 },
    ],
  }
}

/** Notifications du compte, avec « nouvelle » pour celles arrivées depuis la dernière ouverture. */
routesSuivi.get('/notifications', async (req, res) => {
  const u = req.utilisateur!
  const [liste, compte] = await Promise.all([
    prisma.journal.findMany({ where: await filtreNotifications(u), orderBy: { cree_le: 'desc' }, take: 30 }),
    prisma.compte.findUnique({ where: { id: u.compteId }, select: { notifications_lues_le: true } }),
  ])
  const lues = compte?.notifications_lues_le
  res.set('Cache-Control', 'no-store').json(liste.map((j) => ({ ...serialiserJournal(j), nouvelle: !lues || j.cree_le > lues })))
})

/** Ouverture des notifications : la pastille du nombre de nouvelles revient à zéro. */
routesSuivi.post('/notifications/lues', async (req, res) => {
  await prisma.compte.update({ where: { id: req.utilisateur!.compteId }, data: { notifications_lues_le: new Date() } })
  res.status(204).end()
})

/** Supprime une notification de l'espace du compte (l'entrée du journal, elle, est conservée). */
routesSuivi.delete('/notifications/:id', async (req, res) => {
  const u = req.utilisateur!
  let id: bigint
  try {
    id = BigInt(String(req.params.id))
  } catch {
    throw introuvable('Notification introuvable.')
  }
  const j = await prisma.journal.findFirst({ where: { ...(await filtreNotifications(u)), id } })
  if (!j) throw introuvable('Notification introuvable.')
  await prisma.notification_masquee.upsert({ where: { compte_id_journal_id: { compte_id: u.compteId, journal_id: id } }, create: { compte_id: u.compteId, journal_id: id }, update: {} })
  res.status(204).end()
})

/** Supprime toutes les notifications affichées. */
routesSuivi.delete('/notifications', async (req, res) => {
  const u = req.utilisateur!
  const liste = await prisma.journal.findMany({ where: await filtreNotifications(u), select: { id: true }, orderBy: { cree_le: 'desc' }, take: 200 })
  if (liste.length) await prisma.notification_masquee.createMany({ data: liste.map((j) => ({ compte_id: u.compteId, journal_id: j.id })), skipDuplicates: true })
  res.status(204).end()
})
