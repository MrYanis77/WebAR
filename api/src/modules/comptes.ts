// Modules « comptes » et « charte » : vérification, refus, suspension des partenaires par un agent
// (BF-34, BF-44), acceptation de la charte d'utilisation par le partenaire (BF-41), gestion de tous les
// comptes par les agents (création, consultation, modification) et « Mon compte » (audit du 01/12).
import argon2 from 'argon2'
import { Router } from 'express'
import { randomBytes } from 'node:crypto'
import type { z } from 'zod'
import { schemaChangementMotDePasse, schemaCompteAdmin, schemaConfirmationSuppression, schemaDecisionCompte, schemaDemandeSuppression, schemaMonCompte, schemaSuppressionPartenaire } from '../../../src/commun/schemas.js'
import { config } from '../config.js'
import { versLocal } from '../dates.js'
import { prisma } from '../db.js'
import { ErreurApi, introuvable } from '../erreurs.js'
import { auteur, exigerConnexion, exigerRole, valider } from '../middlewares/index.js'
import { journaliser } from '../services/journal.js'
import { lienApplication, notifierAdresse, notifierCompte } from '../services/notifications.js'
import { creerLienMotDePasse, hacher, SEPT_JOURS } from '../services/motDePasse.js'
import { serialiserPartenaire, serialiserUtilisateur } from '../services/serialiser.js'
import { creerJetonSuppression, lireJetonSuppression, supprimerCompte } from '../services/suppressionCompte.js'
import { structureExiste } from './auth.js'
import { idParam } from './outils.js'

export const routesComptes = Router()
const inclus = { compte: { include: { acceptation_charte: true } } } as const

/** Liste des partenaires : tous pour un agent, sa propre fiche pour un partenaire. */
routesComptes.get('/partenaires', exigerConnexion, async (req, res) => {
  const u = req.utilisateur!
  const liste = await prisma.partenaire.findMany({ where: u.role === 'AGENT' ? {} : { compte_id: u.compteId }, include: inclus, orderBy: { id: 'asc' } })
  res.json(liste.map(serialiserPartenaire))
})

/** Accepter, refuser, suspendre ou réactiver un compte partenaire, avec motif (agents uniquement). */
routesComptes.patch('/admin/comptes/:id', exigerRole('AGENT'), valider(schemaDecisionCompte), async (req, res) => {
  const partenaireId = idParam(req)
  const { statut, motif } = req.body as { statut: 'VERIFIE' | 'REFUSE' | 'SUSPENDU'; motif?: string }
  if (statut !== 'VERIFIE' && (!motif || motif.length < 5)) throw new ErreurApi(400, 'Un motif est obligatoire pour refuser ou suspendre.')
  const p = await prisma.partenaire.findUnique({ where: { id: partenaireId }, include: { compte: true } })
  if (!p) throw introuvable('Partenaire introuvable.')
  const avant = p.compte.statut
  const action = statut === 'VERIFIE' ? (avant === 'SUSPENDU' ? 'REACTIVATION' : 'COMPTE_VERIFIE') : statut === 'REFUSE' ? 'COMPTE_REFUSE' : 'SUSPENSION'
  await prisma.$transaction(async (tx) => {
    await tx.compte.update({ where: { id: p.compte_id }, data: { statut, motif_statut: statut === 'VERIFIE' ? null : motif } })
    // Suspension et réactivation sont des décisions de modération (historique conservé, réexamen possible).
    if (statut === 'SUSPENDU' || (statut === 'VERIFIE' && avant === 'SUSPENDU'))
      await tx.decision.create({
        data: {
          agent_id: req.utilisateur!.compteId,
          contenu_type: 'COMPTE',
          compte_vise_id: p.compte_id,
          action: statut === 'SUSPENDU' ? 'SUSPENDRE' : 'REACTIVER',
          motif: motif && motif.length >= 5 ? motif : 'Compte conforme après examen.',
        },
      })
    await journaliser(auteur(req), action, 'Compte', p.id, p.nom_structure, motif ? { motif } : undefined, tx)
  })
  const textes: Record<string, string> = {
    VERIFIE: avant === 'SUSPENDU' ? 'Votre compte est réactivé.' : 'Votre compte partenaire est vérifié : vous pouvez vous connecter, accepter la charte puis créer vos affiches.',
    REFUSE: `Votre inscription est refusée. Motif : ${motif}`,
    SUSPENDU: `Votre compte est suspendu. Motif : ${motif}\nVous pouvez demander un réexamen depuis votre espace.`,
  }
  notifierCompte(p.compte_id, 'Décision sur votre compte partenaire', textes[statut])
  const maj = await prisma.partenaire.findUnique({ where: { id: partenaireId }, include: inclus })
  res.json(serialiserPartenaire(maj!))
})

/** Acceptation de la charte en vigueur ; la version et la date sont enregistrées. */
routesComptes.post('/charte/acceptation', exigerConnexion, async (req, res) => {
  const u = req.utilisateur!
  const existante = await prisma.acceptation_charte.findUnique({ where: { compte_id_version_charte: { compte_id: u.compteId, version_charte: config.versionCharte } } })
  const a =
    existante ??
    (await prisma.$transaction(async (tx) => {
      const cree = await tx.acceptation_charte.create({ data: { compte_id: u.compteId, version_charte: config.versionCharte } })
      await journaliser(auteur(req), 'CHARTE_ACCEPTEE', 'Compte', u.compteId, u.structure, { version: config.versionCharte }, tx)
      return cree
    }))
  res.json({ version: a.version_charte, accepteeLe: versLocal(a.acceptee_le) })
})

routesComptes.get('/charte', exigerConnexion, async (req, res) => {
  const a = await prisma.acceptation_charte.findFirst({ where: { compte_id: req.utilisateur!.compteId }, orderBy: { acceptee_le: 'desc' } })
  res.json({ version: config.versionCharte, accepteeLe: versLocal(a?.acceptee_le) ?? null })
})

// ---------------------------------------------------------------- comptes (agents) : agents et partenaires

const inclusCompte = { partenaire: true, acceptation_charte: true } as const
type DonneesCompte = z.infer<typeof schemaCompteAdmin>

/** Tous les comptes, agents et partenaires, avec leurs données (agents uniquement). */
routesComptes.get('/admin/utilisateurs', exigerRole('AGENT'), async (_req, res) => {
  const liste = await prisma.compte.findMany({ include: inclusCompte, orderBy: [{ role: 'asc' }, { cree_le: 'desc' }] })
  res.json(liste.map(serialiserUtilisateur))
})

/** Adresse et structure libres (hors du compte modifié). */
async function verifierUnicite(d: { email: string; nomStructure?: string; role: string }, compteId?: number, partenaireId?: number) {
  const autre = await prisma.compte.findUnique({ where: { email: d.email }, select: { id: true } })
  if (autre && autre.id !== compteId) throw new ErreurApi(409, 'Un autre compte utilise déjà cette adresse e-mail.')
  if (d.role === 'PARTENAIRE' && d.nomStructure && (await structureExiste(d.nomStructure, partenaireId)))
    throw new ErreurApi(409, `Une structure nommée « ${d.nomStructure} » a déjà un compte.`)
}

/**
 * Création d'un compte agent ou partenaire par un agent. Sans mot de passe saisi, la personne reçoit un
 * lien (valable 7 jours) pour choisir le sien.
 */
routesComptes.post('/admin/utilisateurs', exigerRole('AGENT'), valider(schemaCompteAdmin), async (req, res) => {
  const d = req.body as DonneesCompte
  await verifierUnicite(d)
  const provisoire = !d.motDePasse
  const hash = await hacher(d.motDePasse || randomBytes(24).toString('base64url'))
  const c = await prisma.$transaction(async (tx) => {
    const cree = await tx.compte.create({
      data: { email: d.email, mot_de_passe_hash: hash, role: d.role, statut: d.statut, motif_statut: d.statut === 'VERIFIE' ? null : d.motif || null, nom_affiche: d.nom },
    })
    if (d.role === 'PARTENAIRE')
      await tx.partenaire.create({ data: { compte_id: cree.id, nom_structure: d.nomStructure!, secteur: d.secteur!, adresse: d.adresse!, contact_telephone: d.contactTelephone ?? null } })
    await journaliser(auteur(req), d.role === 'AGENT' ? 'COMPTE_AGENT_CREE' : 'COMPTE_PARTENAIRE_CREE', 'Compte', cree.id, d.role === 'AGENT' ? d.nom : d.nomStructure!, undefined, tx)
    return cree
  })
  const espace = d.role === 'AGENT' ? 'agent de la mairie' : `partenaire pour « ${d.nomStructure} »`
  if (provisoire) {
    const url = await creerLienMotDePasse(c.id, SEPT_JOURS)
    notifierCompte(c.id, 'Votre compte Mira est créé', `Un agent de la mairie vient de vous créer un compte ${espace} sur le back-office de Mira (identifiant : ${d.email}).\n\nChoisissez votre mot de passe avec ce lien, valable 7 jours.`, {
      libelle: 'Choisir mon mot de passe',
      url,
    })
  } else
    notifierCompte(
      c.id,
      'Votre compte Mira est créé',
      `Un agent de la mairie vient de vous créer un compte ${espace} sur le back-office de Mira (identifiant : ${d.email}). Le mot de passe vous sera communiqué par la mairie ; vous pourrez le changer dans « Mon compte ».`,
      { libelle: 'Se connecter', url: lienApplication('/backoffice/connexion') },
    )
  const cree = await prisma.compte.findUniqueOrThrow({ where: { id: c.id }, include: inclusCompte })
  res.status(201).json(serialiserUtilisateur(cree))
})

/** Modification de toutes les données d'un compte par un agent (pas le statut de son propre compte). */
routesComptes.put('/admin/utilisateurs/:id', exigerRole('AGENT'), valider(schemaCompteAdmin), async (req, res) => {
  const id = idParam(req)
  const d = req.body as DonneesCompte
  const c = await prisma.compte.findUnique({ where: { id }, include: { partenaire: true } })
  if (!c) throw introuvable('Compte introuvable.')
  if (d.role !== c.role) throw new ErreurApi(400, 'Le rôle d’un compte ne change pas : créez un nouveau compte.')
  if (id === req.utilisateur!.compteId && d.statut !== c.statut) throw new ErreurApi(400, 'Vous ne pouvez pas changer le statut de votre propre compte.')
  if (d.statut !== 'VERIFIE' && d.statut !== c.statut && (!d.motif || d.motif.length < 5))
    throw new ErreurApi(400, 'Un motif est obligatoire pour refuser, suspendre ou remettre en attente (5 caractères minimum).')
  await verifierUnicite(d, c.id, c.partenaire?.id)
  const hash = d.motDePasse ? await hacher(d.motDePasse) : null
  await prisma.$transaction(async (tx) => {
    await tx.compte.update({
      where: { id },
      data: {
        nom_affiche: d.nom,
        email: d.email,
        statut: d.statut,
        motif_statut: d.statut === 'VERIFIE' ? null : d.statut === c.statut ? (d.motif || c.motif_statut) : d.motif,
        ...(hash ? { mot_de_passe_hash: hash, echecs_connexion: 0, bloque_jusqua: null } : {}),
      },
    })
    if (c.partenaire)
      await tx.partenaire.update({
        where: { id: c.partenaire.id },
        data: {
          nom_structure: d.nomStructure || c.partenaire.nom_structure,
          secteur: d.secteur || c.partenaire.secteur,
          adresse: d.adresse || c.partenaire.adresse,
          contact_telephone: d.contactTelephone ?? null,
        },
      })
    if (d.statut !== c.statut && (d.statut === 'SUSPENDU' || c.statut === 'SUSPENDU'))
      await tx.decision.create({
        data: {
          agent_id: req.utilisateur!.compteId,
          contenu_type: 'COMPTE',
          compte_vise_id: id,
          action: d.statut === 'SUSPENDU' ? 'SUSPENDRE' : 'REACTIVER',
          motif: d.motif && d.motif.length >= 5 ? d.motif : 'Compte conforme après examen.',
        },
      })
    await journaliser(auteur(req), 'COMPTE_MODIFIE', 'Compte', c.partenaire?.id ?? id, c.partenaire?.nom_structure ?? d.nom, d.statut !== c.statut ? { statut: d.statut } : undefined, tx)
  })
  // Mails : changements importants seulement (adresse, mot de passe, statut).
  const changements: string[] = []
  if (d.email !== c.email) changements.push(`adresse de connexion : ${d.email}`)
  if (hash) changements.push('mot de passe')
  if (changements.length) {
    notifierCompte(id, 'Votre compte Mira a été modifié', `Un agent de la mairie a modifié votre compte : ${changements.join(', ')}.`)
    if (d.email !== c.email) notifierAdresse(c.email, c.nom_affiche, 'Votre adresse de connexion a changé', `Votre compte Mira utilise désormais l’adresse ${d.email}. Si ce changement vous surprend, contactez la mairie.`)
  }
  if (d.statut !== c.statut) {
    const textes: Record<string, string> = {
      VERIFIE: c.statut === 'SUSPENDU' ? 'Votre compte est réactivé.' : 'Votre compte est vérifié : vous pouvez vous connecter.',
      REFUSE: `Votre compte est refusé. Motif : ${d.motif}`,
      SUSPENDU: `Votre compte est suspendu. Motif : ${d.motif}\nVous pouvez demander un réexamen depuis votre espace.`,
      EN_ATTENTE: `Votre compte est remis en attente de vérification. Motif : ${d.motif}`,
    }
    notifierCompte(id, 'Décision sur votre compte', textes[d.statut], { libelle: 'Ouvrir Mira', url: lienApplication('/backoffice/connexion') })
  }
  res.json(serialiserUtilisateur(await prisma.compte.findUniqueOrThrow({ where: { id }, include: inclusCompte })))
})

/** Envoie à la personne un lien (valable 7 jours) pour choisir un nouveau mot de passe. */
routesComptes.post('/admin/utilisateurs/:id/lien-mot-de-passe', exigerRole('AGENT'), async (req, res) => {
  const c = await prisma.compte.findUnique({ where: { id: idParam(req) } })
  if (!c) throw introuvable('Compte introuvable.')
  const url = await creerLienMotDePasse(c.id, SEPT_JOURS)
  notifierCompte(c.id, 'Choisissez un nouveau mot de passe', 'Un agent de la mairie vous envoie un lien pour choisir un nouveau mot de passe. Il est valable 7 jours et ne sert qu’une fois.', {
    libelle: 'Choisir un nouveau mot de passe',
    url,
  })
  await journaliser(auteur(req), 'LIEN_MOT_DE_PASSE', 'Compte', c.id, c.nom_affiche)
  res.status(204).end()
})

// ---------------------------------------------------------------- mon compte (chacun pour soi)

routesComptes.get('/compte', exigerConnexion, async (req, res) => {
  res.json(serialiserUtilisateur(await prisma.compte.findUniqueOrThrow({ where: { id: req.utilisateur!.compteId }, include: inclusCompte })))
})

/** Données de son propre compte ; changer d'adresse e-mail demande le mot de passe actuel. */
routesComptes.put('/compte', exigerConnexion, valider(schemaMonCompte), async (req, res) => {
  const u = req.utilisateur!
  const d = req.body as z.infer<typeof schemaMonCompte>
  const c = await prisma.compte.findUniqueOrThrow({ where: { id: u.compteId }, include: { partenaire: true } })
  if (d.email !== c.email) {
    if (!d.motDePasseActuel || !(await argon2.verify(c.mot_de_passe_hash, d.motDePasseActuel)))
      throw new ErreurApi(400, 'Mot de passe actuel incorrect : il est demandé pour changer d’adresse e-mail.')
    if (await prisma.compte.findUnique({ where: { email: d.email }, select: { id: true } })) throw new ErreurApi(409, 'Un autre compte utilise déjà cette adresse e-mail.')
  }
  if (c.partenaire) {
    if (!d.nomStructure || !d.secteur || !d.adresse) throw new ErreurApi(400, 'Structure, secteur et adresse sont obligatoires.')
    if (await structureExiste(d.nomStructure, c.partenaire.id)) throw new ErreurApi(409, `Une structure nommée « ${d.nomStructure} » a déjà un compte.`)
  }
  await prisma.$transaction(async (tx) => {
    await tx.compte.update({ where: { id: c.id }, data: { nom_affiche: d.nom, email: d.email } })
    if (c.partenaire)
      await tx.partenaire.update({
        where: { id: c.partenaire.id },
        data: { nom_structure: d.nomStructure!, secteur: d.secteur!, adresse: d.adresse!, contact_telephone: d.contactTelephone ?? null },
      })
    await journaliser(auteur(req), 'COMPTE_MODIFIE', 'Compte', c.partenaire?.id ?? c.id, d.nomStructure || d.nom, undefined, tx)
  })
  notifierCompte(c.id, 'Votre compte Mira a été modifié', 'Les informations de votre compte viennent d’être modifiées depuis « Mon compte ». Si vous n’êtes pas à l’origine de ce changement, contactez la mairie.')
  if (d.email !== c.email) notifierAdresse(c.email, c.nom_affiche, 'Votre adresse de connexion a changé', `Votre compte Mira utilise désormais l’adresse ${d.email}. Si ce changement vous surprend, contactez la mairie.`)
  res.json(serialiserUtilisateur(await prisma.compte.findUniqueOrThrow({ where: { id: c.id }, include: inclusCompte })))
})

/** Changement de son mot de passe (l'actuel est demandé) ; un mail le confirme. */
routesComptes.put('/compte/mot-de-passe', exigerConnexion, valider(schemaChangementMotDePasse), async (req, res) => {
  const { motDePasseActuel, nouveau } = req.body as z.infer<typeof schemaChangementMotDePasse>
  const c = await prisma.compte.findUniqueOrThrow({ where: { id: req.utilisateur!.compteId } })
  if (!(await argon2.verify(c.mot_de_passe_hash, motDePasseActuel))) throw new ErreurApi(400, 'Mot de passe actuel incorrect.')
  await prisma.compte.update({ where: { id: c.id }, data: { mot_de_passe_hash: await hacher(nouveau) } })
  await journaliser(auteur(req), 'MOT_DE_PASSE_MODIFIE', 'Compte', c.id, c.email)
  notifierCompte(c.id, 'Votre mot de passe a été modifié', 'Le mot de passe de votre compte Mira vient d’être modifié depuis « Mon compte ». Si vous n’êtes pas à l’origine de ce changement, contactez immédiatement la mairie.')
  res.status(204).end()
})

// ---------------------------------------------------------------- suppression des comptes (demande du 01/12)

/**
 * Agent ou partenaire : demande de suppression de son propre compte. Le mot de passe est redemandé, puis un
 * mail envoie le lien de confirmation (valable 1 heure) : rien n'est supprimé avant le clic sur ce lien.
 */
routesComptes.post('/compte/suppression', exigerConnexion, valider(schemaDemandeSuppression), async (req, res) => {
  const { motDePasse } = req.body as z.infer<typeof schemaDemandeSuppression>
  const c = await prisma.compte.findUniqueOrThrow({ where: { id: req.utilisateur!.compteId } })
  if (!(await argon2.verify(c.mot_de_passe_hash, motDePasse))) throw new ErreurApi(400, 'Mot de passe incorrect.')
  // Dernier agent : refusé dès la demande, plutôt qu'au clic sur le lien.
  if (c.role === 'AGENT' && !(await prisma.compte.count({ where: { role: 'AGENT', statut: 'VERIFIE', id: { not: c.id } } })))
    throw new ErreurApi(409, 'Vous êtes le dernier agent de la mairie : créez ou vérifiez un autre compte agent avant de supprimer le vôtre.')
  const jeton = creerJetonSuppression(c.id, c.mot_de_passe_hash)
  notifierCompte(
    c.id,
    'Confirmez la suppression de votre compte Mira',
    c.role === 'AGENT'
      ? 'Vous avez demandé la suppression de votre compte agent. Les affiches, animations et fichiers de la Ville que vous avez créés seront confiés à un autre agent.\n\nPour confirmer, ouvrez ce lien (valable 1 heure). Si vous n’êtes pas à l’origine de cette demande, ignorez ce mail et changez votre mot de passe.'
      : 'Vous avez demandé la suppression de votre compte partenaire. Vos affiches, animations, spectacles et fichiers seront définitivement supprimés : leurs QR codes ne fonctionneront plus.\n\nPour confirmer, ouvrez ce lien (valable 1 heure). Si vous n’êtes pas à l’origine de cette demande, ignorez ce mail et changez votre mot de passe.',
    { libelle: 'Confirmer la suppression', url: lienApplication(`/backoffice/suppression-compte?jeton=${encodeURIComponent(jeton)}`) },
  )
  await journaliser(auteur(req), 'SUPPRESSION_COMPTE_DEMANDEE', 'Compte', c.id, req.utilisateur!.role === 'AGENT' ? c.nom_affiche : req.utilisateur!.structure)
  res.status(204).end()
})

/**
 * Clic sur le lien du mail : le compte est supprimé (la session en cours, si c'est la sienne, est fermée).
 * Route publique, sans jeton anti-CSRF (le lien s'ouvre souvent sans session) : le jeton signé du mail suffit.
 */
export const routesSuppressionPublique = Router()
routesSuppressionPublique.post('/compte/suppression/confirmer', valider(schemaConfirmationSuppression), async (req, res) => {
  const c = await lireJetonSuppression((req.body as { jeton: string }).jeton)
  const supprime = await supprimerCompte(c.id)
  await journaliser({ compteId: null, libelle: supprime.libelle }, 'SUPPRESSION_COMPTE', 'Compte', c.partenaire?.id ?? c.id, supprime.libelle, { par: 'la personne elle-même' })
  notifierAdresse(supprime.email, supprime.nom, 'Votre compte Mira est supprimé', 'Votre compte a bien été supprimé, comme vous l’avez demandé. Merci d’avoir utilisé Mira.')
  if (req.session.compteId === c.id)
    req.session.destroy(() => {
      res.clearCookie('mtb.sid')
      res.status(204).end()
    })
  else res.status(204).end()
})

/** Un agent supprime le compte d'un partenaire, avec un motif envoyé par mail au partenaire. */
routesComptes.post('/admin/comptes/:id/suppression', exigerRole('AGENT'), valider(schemaSuppressionPartenaire), async (req, res) => {
  const { motif } = req.body as z.infer<typeof schemaSuppressionPartenaire>
  const p = await prisma.partenaire.findUnique({ where: { id: idParam(req) } })
  if (!p) throw introuvable('Partenaire introuvable.')
  const supprime = await supprimerCompte(p.compte_id)
  await journaliser(auteur(req), 'SUPPRESSION_COMPTE', 'Compte', p.id, p.nom_structure, { motif })
  notifierAdresse(
    supprime.email,
    supprime.nom,
    'Votre compte partenaire Mira est supprimé',
    `La mairie a supprimé votre compte partenaire « ${p.nom_structure} », ainsi que vos affiches, animations et spectacles.\nMotif : ${motif}\n\nPour toute question, contactez la mairie.`,
  )
  res.status(204).end()
})
