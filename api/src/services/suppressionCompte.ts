// Suppression d'un compte (demande du 01/12) : chacun supprime son propre compte après confirmation par
// mail ; un agent supprime le compte d'un partenaire avec un motif.
//
// · Partenaire : ses affiches, animations, spectacles, emplacements proposés et fichiers sont supprimés avec
//   lui (fichiers effacés du disque). Si un contenu de la Ville (ou d'un autre partenaire) s'appuie encore
//   sur l'un d'eux, la suppression est refusée (409) en le nommant.
// · Agent : les contenus de la Ville qu'il a créés et ses décisions passent à un autre agent ; le dernier
//   agent vérifié ne peut pas supprimer son compte (la mairie garderait un back-office sans agent).
// Le journal garde la trace (auteur vidé par la base, libellé conservé).
import { createHmac, timingSafeEqual } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { config } from '../config.js'
import { prisma } from '../db.js'
import { conflit, ErreurApi, introuvable } from '../erreurs.js'
import { cheminAbsolu } from './stockage.js'

/** Durée de validité du lien de confirmation envoyé par mail. */
export const VALIDITE_LIEN_SUPPRESSION_MS = 60 * 60 * 1000

const signer = (charge: string) => createHmac('sha256', config.secretSession).update(`suppression-compte:${charge}`).digest('base64url')

/**
 * Jeton du lien de confirmation : compte, échéance et empreinte du mot de passe actuel, signés (HMAC). Il
 * n'est pas stocké : il devient caduc à l'échéance, si le mot de passe change, et une fois le compte supprimé.
 */
export function creerJetonSuppression(compteId: number, motDePasseHash: string, maintenant = Date.now()) {
  const charge = Buffer.from(JSON.stringify({ c: compteId, e: maintenant + VALIDITE_LIEN_SUPPRESSION_MS, m: empreinte(motDePasseHash) })).toString('base64url')
  return `${charge}.${signer(charge)}`
}

const empreinte = (hash: string) => createHmac('sha256', config.secretSession).update(hash).digest('base64url').slice(0, 16)

/** Compte visé par un jeton valide ; erreur 400 sinon (lien modifié, expiré ou déjà utilisé). */
export async function lireJetonSuppression(jeton: string) {
  const invalide = () => new ErreurApi(400, 'Ce lien de suppression n’est plus valable : refaites la demande depuis « Mon compte ».')
  const [charge, signature] = jeton.split('.')
  if (!charge || !signature) throw invalide()
  const attendue = Buffer.from(signer(charge))
  const recue = Buffer.from(signature)
  if (attendue.length !== recue.length || !timingSafeEqual(attendue, recue)) throw invalide()
  let d: { c: number; e: number; m: string }
  try {
    d = JSON.parse(Buffer.from(charge, 'base64url').toString('utf8'))
  } catch {
    throw invalide()
  }
  if (!Number.isInteger(d.c) || typeof d.e !== 'number' || d.e < Date.now()) throw invalide()
  const c = await prisma.compte.findUnique({ where: { id: d.c }, include: { partenaire: true } })
  if (!c || empreinte(c.mot_de_passe_hash) !== d.m) throw invalide()
  return c
}

/** Supprime un compte et ce qui lui appartient ; renvoie de quoi prévenir la personne (adresse, nom). */
export async function supprimerCompte(compteId: number) {
  const c = await prisma.compte.findUnique({ where: { id: compteId }, include: { partenaire: true } })
  if (!c) throw introuvable('Compte introuvable.')
  const libelle = c.partenaire?.nom_structure ?? c.nom_affiche
  if (c.role === 'AGENT') await supprimerAgent(c.id)
  else await supprimerPartenaire(c.id)
  return { email: c.email, nom: c.nom_affiche, libelle, role: c.role }
}

async function supprimerAgent(id: number) {
  const successeur = await prisma.compte.findFirst({ where: { role: 'AGENT', statut: 'VERIFIE', id: { not: id } }, orderBy: { cree_le: 'asc' } })
  if (!successeur) throw conflit('Vous êtes le dernier agent de la mairie : créez ou vérifiez un autre compte agent avant de supprimer le vôtre.')
  await prisma.$transaction(async (tx) => {
    // Les contenus de la Ville restent : ils passent à un autre agent, comme ses décisions de modération.
    await tx.affiche.updateMany({ where: { proprietaire_id: id }, data: { proprietaire_id: successeur.id } })
    await tx.animation.updateMany({ where: { proprietaire_id: id }, data: { proprietaire_id: successeur.id } })
    await tx.fichier.updateMany({ where: { proprietaire_id: id }, data: { proprietaire_id: successeur.id } })
    await tx.decision.updateMany({ where: { agent_id: id }, data: { agent_id: successeur.id } })
    await tx.compte.delete({ where: { id } })
  })
}

async function supprimerPartenaire(id: number) {
  const [animations, lieux, fichiers] = await Promise.all([
    prisma.animation.findMany({ where: { proprietaire_id: id }, select: { id: true } }),
    prisma.lieu.findMany({ where: { proprietaire_id: id }, select: { id: true, nom: true } }),
    prisma.fichier.findMany({ where: { proprietaire_id: id }, select: { id: true, chemin: true, chemin_original: true } }),
  ])
  const idsAnim = animations.map((a) => a.id)
  const idsLieux = lieux.map((l) => l.id)
  const idsFichiers = fichiers.map((f) => f.id)
  const autres = { proprietaire_id: { not: id } }

  // Contenus d'autres comptes qui s'appuient sur ceux du partenaire : on ne les casse pas.
  const [affichesLiees, animationsLiees] = await Promise.all([
    prisma.affiche.findMany({
      where: { ...autres, OR: [{ animation_affiche_id: { in: idsAnim } }, { lieu_id: { in: idsLieux } }, { image_id: { in: idsFichiers } }] },
      select: { nom: true },
    }),
    prisma.animation.findMany({
      where: { ...autres, OR: [{ lieu_id: { in: idsLieux } }, { modele_id: { in: idsFichiers } }] },
      select: { titre: true },
    }),
  ])
  const bloquants = [...affichesLiees.map((a) => `l’affiche « ${a.nom} »`), ...animationsLiees.map((a) => `l’animation « ${a.titre} »`)]
  if (bloquants.length)
    throw conflit(`Ce compte ne peut pas être supprimé : ${bloquants.join(', ')} d’un autre compte utilise encore ses contenus. Changez-les d’abord.`)

  await prisma.$transaction(async (tx) => {
    await tx.affiche.deleteMany({ where: { proprietaire_id: id } })
    // Spectacle du partenaire mis en avant par une affiche de la Ville : la mise en avant est simplement retirée.
    await tx.affiche.updateMany({ where: { animation_lieu_id: { in: idsAnim } }, data: { animation_lieu_id: null } })
    await tx.animation.updateMany({ where: { son_id: { in: idsFichiers } }, data: { son_id: null } })
    await tx.animation.deleteMany({ where: { proprietaire_id: id } })
    await tx.lieu.deleteMany({ where: { proprietaire_id: id } })
    await tx.photo_facade.deleteMany({ where: { fichier_id: { in: idsFichiers } } })
    await tx.fichier.deleteMany({ where: { proprietaire_id: id } })
    await tx.zone_affichage.deleteMany({ where: { propose_par_id: id, active: false } })
    // Fiche partenaire, charte et notifications partent avec le compte (ON DELETE CASCADE).
    await tx.compte.delete({ where: { id } })
  })
  for (const f of fichiers) {
    await rm(cheminAbsolu(f.chemin), { force: true }).catch(() => {})
    if (f.chemin_original) await rm(cheminAbsolu(f.chemin_original), { force: true }).catch(() => {})
  }
}
