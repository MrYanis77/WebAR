// Module « auth » : inscription des partenaires, connexion (mot de passe Argon2id puis, pour les agents,
// code à usage unique reçu par mail), blocage après 5 échecs, déconnexion (BF-34, BNF-10, BNF-23).
import argon2 from 'argon2'
import type { Request } from 'express'
import { Router } from 'express'
import { z } from 'zod'
import { schemaCodeConnexion, schemaConnexion, schemaInscription, schemaMotDePasseOublie, schemaReinitialisation, zEmail } from '../../../src/commun/schemas.js'
import type { Session } from '../../../src/commun/types.js'
import { config } from '../config.js'
import { prisma } from '../db.js'
import { ErreurApi } from '../erreurs.js'
import { generateCsrfToken, limiteConnexion, limiteInscription, limiteVerification, valider, type Utilisateur } from '../middlewares/index.js'
import { verifierAltcha } from '../services/altcha.js'
import { journaliser } from '../services/journal.js'
import { envoyerCode, peutRenvoyer, verifierCode } from '../services/codeConnexion.js'
import { lienApplication, notifierAgents, notifierCompte } from '../services/notifications.js'
import { creerLienMotDePasse, empreinteJeton, hacher, UNE_HEURE } from '../services/motDePasse.js'
import { domaineEmailValide } from '../services/verificationEmail.js'

export const routesAuth = Router()

const ECHECS_MAX = 5
const BLOCAGE_MS = 15 * 60 * 1000

/** Une structure du même nom (casse ignorée par la base) a-t-elle déjà un compte ? */
export async function structureExiste(nom: string, saufPartenaireId?: number) {
  const p = await prisma.partenaire.findFirst({ where: { nom_structure: nom.trim(), ...(saufPartenaireId ? { NOT: { id: saufPartenaireId } } : {}) }, select: { id: true } })
  return !!p
}

export function versSession(u: Utilisateur): Session {
  return { role: u.role, nom: u.nom, email: u.email, structure: u.structure, partenaireId: u.partenaireId ? String(u.partenaireId) : undefined }
}

/** Ouvre une session neuve (régénération de l'identifiant après connexion). */
function ouvrirSession(req: Request, compteId: number) {
  return new Promise<void>((ok, ko) =>
    req.session.regenerate((err) => {
      if (err) return ko(err)
      req.session.compteId = compteId
      req.session.save((e) => (e ? ko(e) : ok()))
    }),
  )
}

/** Session courante (ou null), et jeton anti-CSRF à joindre aux requêtes connectées. */
routesAuth.get('/session', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ session: req.utilisateur ? versSession(req.utilisateur) : null })
})

routesAuth.get('/csrf', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ jeton: generateCsrfToken(req, res) })
})

/** Inscription d'un partenaire : compte inactif tant qu'un agent ne l'a pas vérifié (BF-34). */
routesAuth.post('/inscription', limiteInscription, valider(schemaInscription), async (req, res) => {
  const d = req.body as {
    nomStructure: string
    secteur: string
    adresse: string
    contactNom: string
    contactTelephone?: string
    email: string
    motDePasse: string
    altcha: string
  }
  await verifierAltcha(d.altcha)
  if (await prisma.compte.findUnique({ where: { email: d.email } })) throw new ErreurApi(409, 'Un compte existe déjà avec cette adresse e-mail.')
  if (await structureExiste(d.nomStructure)) throw new ErreurApi(409, `Une structure nommée « ${d.nomStructure} » a déjà un compte : connectez-vous, ou contactez la mairie.`)
  if (!(await domaineEmailValide(d.email))) throw new ErreurApi(400, 'Cette adresse e-mail ne peut pas recevoir de mails : vérifiez le nom de domaine (après « @ »).')
  const hash = await hacher(d.motDePasse)
  await prisma.$transaction(async (tx) => {
    const c = await tx.compte.create({
      data: { email: d.email, mot_de_passe_hash: hash, role: 'PARTENAIRE', statut: 'EN_ATTENTE', nom_affiche: d.contactNom },
    })
    const p = await tx.partenaire.create({
      data: { compte_id: c.id, nom_structure: d.nomStructure, secteur: d.secteur, adresse: d.adresse, contact_telephone: d.contactTelephone || null },
    })
    await journaliser({ compteId: c.id, libelle: d.nomStructure }, 'INSCRIPTION', 'Compte', p.id, d.nomStructure, undefined, tx)
  })
  notifierAgents(`Inscription à vérifier : ${d.nomStructure}`, `${d.nomStructure} (${d.secteur}) demande un compte partenaire.`, { libelle: 'Vérifier la demande', url: lienApplication('/backoffice/comptes') })
  const cree = await prisma.compte.findUnique({ where: { email: d.email }, select: { id: true } })
  if (cree)
    notifierCompte(
      cree.id,
      'Votre demande de compte partenaire est bien reçue',
      `Votre demande de compte partenaire pour « ${d.nomStructure} » est bien enregistrée.

Un agent de la mairie va la vérifier : vous recevrez sa décision par mail. Vous pourrez ensuite vous connecter, accepter la charte d’utilisation et créer vos affiches.`,
    )
  res.status(201).json({ statut: 'EN_ATTENTE' })
})

/** 1re étape : e-mail et mot de passe. Un agent reçoit ensuite un code par mail (2e étape). */
routesAuth.post('/connexion', limiteConnexion, valider(schemaConnexion), async (req, res) => {
  const { email, motDePasse } = req.body as { email: string; motDePasse: string }
  const c = await prisma.compte.findUnique({ where: { email }, include: { partenaire: true } })
  if (c?.bloque_jusqua && c.bloque_jusqua > new Date()) throw new ErreurApi(429, 'Compte temporairement bloqué après 5 essais. Réessayez dans 15 minutes.')
  if (!c || !(await argon2.verify(c.mot_de_passe_hash, motDePasse))) {
    if (c) {
      const echecs = c.echecs_connexion + 1
      await prisma.compte.update({
        where: { id: c.id },
        data: { echecs_connexion: echecs >= ECHECS_MAX ? 0 : echecs, bloque_jusqua: echecs >= ECHECS_MAX ? new Date(Date.now() + BLOCAGE_MS) : null },
      })
      if (echecs >= ECHECS_MAX) throw new ErreurApi(429, 'Compte temporairement bloqué après 5 essais. Réessayez dans 15 minutes.')
      throw new ErreurApi(401, `Identifiants incorrects (${echecs}/${ECHECS_MAX}).`)
    }
    throw new ErreurApi(401, 'Identifiants incorrects.')
  }
  await prisma.compte.update({ where: { id: c.id }, data: { echecs_connexion: 0, bloque_jusqua: null } })
  if (c.statut === 'EN_ATTENTE') throw new ErreurApi(403, 'Votre compte est en attente de vérification par la mairie. Vous serez prévenu par mail.')
  if (c.statut === 'REFUSE') throw new ErreurApi(403, `Inscription refusée : ${c.motif_statut ?? 'motif communiqué par mail'}.`)
  if (c.statut === 'SUSPENDU') throw new ErreurApi(403, `Compte suspendu : ${c.motif_statut ?? 'motif communiqué par mail'}. Vous pouvez demander un réexamen.`)
  if (c.role === 'AGENT' && config.doubleAuthentification) {
    await envoyerCode(req, c)
    res.json({ etape: 'CODE' })
    return
  }
  await ouvrirSession(req, c.id)
  await prisma.compte.update({ where: { id: c.id }, data: { derniere_connexion: new Date() } })
  await journaliser({ compteId: c.id, libelle: c.partenaire?.nom_structure ?? c.nom_affiche }, 'CONNEXION', 'Compte', c.id, c.email)
  res.json({ etape: 'CONNECTE' })
})

/** 2e étape pour les agents : code à 6 chiffres reçu par mail. */
routesAuth.post('/code', limiteConnexion, valider(schemaCodeConnexion), async (req, res) => {
  const id = await verifierCode(req, (req.body as { code: string }).code)
  const c = await prisma.compte.findUnique({ where: { id } })
  if (!c || c.statut !== 'VERIFIE') throw new ErreurApi(401, 'Compte indisponible.')
  await ouvrirSession(req, c.id)
  await prisma.compte.update({ where: { id: c.id }, data: { derniere_connexion: new Date() } })
  await journaliser({ compteId: c.id, libelle: c.nom_affiche }, 'CONNEXION', 'Compte', c.id, c.email)
  res.json({ etape: 'CONNECTE' })
})

/** Nouveau code par mail (le précédent est remplacé). */
routesAuth.post('/code/renvoi', limiteConnexion, async (req, res) => {
  const c = await prisma.compte.findUnique({ where: { id: peutRenvoyer(req) } })
  if (!c) throw new ErreurApi(401, 'Session expirée : reprenez la connexion.')
  await envoyerCode(req, c)
  res.status(204).end()
})

routesAuth.post('/deconnexion', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('mtb.sid')
    res.status(204).end()
  })
})

/**
 * Vérifications en direct du formulaire d'inscription : la structure et l'adresse e-mail sont-elles
 * libres, et le domaine de l'adresse peut-il recevoir des mails ?
 */
routesAuth.get('/disponibilite', limiteVerification, async (req, res) => {
  const email = zEmail.safeParse(req.query.email)
  const structure = typeof req.query.structure === 'string' ? req.query.structure.trim().slice(0, 150) : ''
  const r: { emailLibre?: boolean; emailValide?: boolean; structureLibre?: boolean } = {}
  if (email.success) {
    const [existe, valide] = await Promise.all([prisma.compte.findUnique({ where: { email: email.data }, select: { id: true } }), domaineEmailValide(email.data)])
    r.emailLibre = !existe
    r.emailValide = valide
  } else if (req.query.email) r.emailValide = false
  if (structure) r.structureLibre = !(await structureExiste(structure))
  res.set('Cache-Control', 'no-store').json(r)
})

/**
 * Mot de passe oublié : un lien valable 1 heure est envoyé par mail. La réponse est la même que l'adresse
 * corresponde à un compte ou non (on ne révèle pas quels comptes existent).
 */
routesAuth.post('/mot-de-passe-oublie', limiteConnexion, valider(schemaMotDePasseOublie), async (req, res) => {
  const { email } = req.body as z.infer<typeof schemaMotDePasseOublie>
  const c = await prisma.compte.findUnique({ where: { email } })
  if (c && c.statut !== 'REFUSE') {
    const url = await creerLienMotDePasse(c.id, UNE_HEURE)
    notifierCompte(
      c.id,
      'Réinitialisation de votre mot de passe',
      'Vous avez demandé à changer le mot de passe de votre compte Mira. Ce lien est valable 1 heure et ne sert qu’une fois.\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce mail : votre mot de passe reste inchangé.',
      { libelle: 'Choisir un nouveau mot de passe', url },
    )
    await journaliser({ compteId: c.id, libelle: c.nom_affiche }, 'MOT_DE_PASSE_OUBLIE', 'Compte', c.id, c.email)
  }
  res.status(204).end()
})

/** Nouveau mot de passe choisi depuis le lien reçu par mail (mot de passe oublié ou compte créé par un agent). */
routesAuth.post('/reinitialisation', limiteConnexion, valider(schemaReinitialisation), async (req, res) => {
  const { jeton, motDePasse } = req.body as z.infer<typeof schemaReinitialisation>
  const c = await prisma.compte.findFirst({ where: { jeton_reinit_hash: empreinteJeton(jeton), jeton_reinit_expire: { gt: new Date() } } })
  if (!c) throw new ErreurApi(400, 'Ce lien n’est plus valable (déjà utilisé ou expiré) : demandez-en un nouveau depuis « Mot de passe oublié ».')
  await prisma.compte.update({
    where: { id: c.id },
    data: { mot_de_passe_hash: await hacher(motDePasse), jeton_reinit_hash: null, jeton_reinit_expire: null, echecs_connexion: 0, bloque_jusqua: null },
  })
  await journaliser({ compteId: c.id, libelle: c.nom_affiche }, 'MOT_DE_PASSE_MODIFIE', 'Compte', c.id, c.email)
  notifierCompte(c.id, 'Votre mot de passe a été modifié', 'Le mot de passe de votre compte Mira vient d’être modifié. Si vous n’êtes pas à l’origine de ce changement, contactez immédiatement la mairie.', {
    libelle: 'Se connecter',
    url: lienApplication('/backoffice/connexion'),
  })
  res.json({ email: c.email })
})
