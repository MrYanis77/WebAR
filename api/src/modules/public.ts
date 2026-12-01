// Module « public » : API sans compte de l'application visiteur (aucun cookie posé).
// GET /public/lieux, /public/affiches/:code, POST /public/statistiques, /public/signalements.
import { Router } from 'express'
import { schemaSignalement, schemaStatistique } from '../../../src/commun/schemas.js'
import { heureArrondie, versLocal } from '../dates.js'
import { prisma } from '../db.js'
import { ErreurApi, introuvable } from '../erreurs.js'
import { limiteSignalements, limiteStatistiques, valider } from '../middlewares/index.js'
import { creerDefi, verifierAltcha } from '../services/altcha.js'
import { journaliser, VISITEUR_ANONYME } from '../services/journal.js'
import { notifierAgents, notifierCompte } from '../services/notifications.js'
import { animationActive, animationAfficheDiffusable, conditionsAffiche, publiable } from '../services/regles.js'
import { chargerProprietaires, serialiserAffiche, serialiserAnimation, serialiserLieu, urlFichier } from '../services/serialiser.js'
import { cibleImage } from '../traitements/cibleImage.js'

export const routesPublic = Router()

const inclusAnimation = { fichier_clip: true, fichier_animation_modele_idTofichier: true, fichier_animation_son_idTofichier: true } as const
// Structure partenaire d'un spectacle proposé : son nom est montré aux visiteurs (audit du 01/12).
const inclusLieu = { fichier: true, compte: { select: { partenaire: { select: { id: true, nom_structure: true } } } } } as const

/** Défi ALTCHA pour le widget anti-robot (inscription, signalement). */
routesPublic.get('/altcha', async (_req, res) => {
  res.set('Cache-Control', 'no-store').json(await creerDefi())
})

/** Lieux visibles et leurs animations en cours ou à venir (BF-05, BF-07, BF-22). */
routesPublic.get('/lieux', async (_req, res) => {
  const maintenant = new Date()
  const [lieux, animations, proprio] = await Promise.all([
    prisma.lieu.findMany({ where: { actif: true, validation: 'VALIDE' }, include: inclusLieu, orderBy: { nom: 'asc' } }),
    prisma.animation.findMany({
      where: {
        type: 'LIEU',
        statut: 'PUBLIEE',
        lieu: { actif: true, validation: 'VALIDE' },
        compte: { statut: 'VERIFIE' },
        OR: [{ fin: null }, { fin: { gte: maintenant } }],
      },
      include: inclusAnimation,
      orderBy: { debut: 'asc' },
    }),
    chargerProprietaires(),
  ])
  res.set('Cache-Control', 'public, max-age=60').json({
    lieux: lieux.map(serialiserLieu),
    animations: animations.map((a) => serialiserAnimation(a, proprio)),
  })
})

/**
 * Affiches diffusées : liste « Les affiches à découvrir » et scanner de l'application visiteur. Pour chaque
 * affiche, de quoi la reconnaître et la trouver : visuel, accroche, fin de diffusion, emplacement
 * d'affichage (zone, adresse, position) et monument vers lequel elle invite.
 */
routesPublic.get('/affiches', async (_req, res) => {
  const maintenant = new Date()
  const candidates = await prisma.affiche.findMany({
    where: { statut: 'PUBLIEE', debut: { lte: maintenant }, fin: { gte: maintenant }, compte: { statut: 'VERIFIE' } },
    select: {
      id: true,
      nom: true,
      accroche: true,
      code_qr: true,
      fin: true,
      fichier: { select: { chemin: true, largeur_px: true, hauteur_px: true } },
      lieu: { select: { id: true, nom: true, nom_court: true, actif: true, validation: true } },
      zone_affichage_affiche_zone_idTozone_affichage: { select: { nom: true, adresse: true, latitude: true, longitude: true } },
      animation_affiche_animation_affiche_idToanimation: { select: { statut: true, type: true } },
    },
    orderBy: { fin: 'asc' },
  })
  const diffusees = []
  for (const a of candidates) {
    // Même règle que l'ouverture par QR code : l'animation de l'affiche doit pouvoir être montrée.
    if (!animationAfficheDiffusable(a.animation_affiche_animation_affiche_idToanimation)) continue
    const c = await conditionsAffiche(a.id)
    if (!c || !publiable(c)) continue
    const zone = a.zone_affichage_affiche_zone_idTozone_affichage
    diffusees.push({
      codeQr: a.code_qr,
      nom: a.nom,
      accroche: a.accroche ?? '',
      fin: versLocal(a.fin),
      image: a.fichier.chemin ? { url: urlFichier(a.fichier.chemin), largeur: a.fichier.largeur_px ?? 0, hauteur: a.fichier.hauteur_px ?? 0 } : null,
      // Le monument n'est cité que s'il est visible sur la carte des visiteurs.
      lieu: a.lieu.actif && a.lieu.validation === 'VALIDE' ? { id: String(a.lieu.id), nom: a.lieu.nom, nomCourt: a.lieu.nom_court } : null,
      emplacement: zone
        ? { nom: zone.nom, adresse: zone.adresse, latitude: zone.latitude === null ? null : Number(zone.latitude), longitude: zone.longitude === null ? null : Number(zone.longitude) }
        : null,
    })
  }
  res.set('Cache-Control', 'public, max-age=60').json(diffusees)
})

/**
 * Description d'une affiche publiée, sinon « indisponible » (410). Mise en cache 60 s au plus :
 * un contenu suspendu ou retiré disparaît en moins de 5 minutes (CR-11).
 */
routesPublic.get('/affiches/:code', async (req, res) => {
  const a = await prisma.affiche.findUnique({ where: { code_qr: String(req.params.code) }, include: { fichier: true, compte: true } })
  if (!a) throw new ErreurApi(404, 'QR code inconnu.', { raison: 'INCONNUE' })
  res.set('Cache-Control', 'public, max-age=60')
  if (a.statut === 'SUSPENDUE' || a.statut === 'RETIREE' || a.compte.statut === 'SUSPENDU') throw new ErreurApi(410, 'Contenu retiré.', { raison: 'RETIREE' })
  const c = await conditionsAffiche(a.id)
  const maintenant = new Date()
  if (a.statut !== 'PUBLIEE' || a.fin < maintenant || a.debut > maintenant || !c || !publiable(c))
    throw new ErreurApi(410, 'Animation expirée ou indisponible.', { raison: 'EXPIREE' })

  // Lieu promu (carte), et spectacle de ce lieu s'il a été choisi.
  const [animAffiche, animLieu, lieu, proprio] = await Promise.all([
    prisma.animation.findUnique({ where: { id: a.animation_affiche_id }, include: inclusAnimation }),
    a.animation_lieu_id ? prisma.animation.findUnique({ where: { id: a.animation_lieu_id }, include: inclusAnimation }) : null,
    prisma.lieu.findUnique({ where: { id: a.lieu_id }, include: inclusLieu }),
    chargerProprietaires(),
  ])
  if (!animAffiche || !lieu) throw new ErreurApi(410, 'Animation indisponible.', { raison: 'EXPIREE' })
  // L'animation suit les dates de l'affiche (et non les siennes) : seule la mairie peut la retirer (CR-11).
  // Avant, un spectacle réutilisé par l'affiche et terminé sur son lieu rendait le QR code « expiré »
  // alors que l'affiche était dans ses dates.
  if (animAffiche.statut === 'SUSPENDUE' || animAffiche.statut === 'RETIREE') throw new ErreurApi(410, 'Contenu retiré.', { raison: 'RETIREE' })
  if (!animationAfficheDiffusable(animAffiche)) throw new ErreurApi(410, 'Animation désactivée.', { raison: 'EXPIREE' })
  const [partenaire, cible] = await Promise.all([
    a.compte.role === 'PARTENAIRE' ? prisma.partenaire.findUnique({ where: { compte_id: a.proprietaire_id } }) : null,
    // Cible 8th Wall du visuel : le téléphone reconnaît l'affiche imprimée et y accroche l'animation.
    cibleImage(a.fichier.chemin, `visuel-${a.image_id}`),
  ])
  res.json({
    affiche: serialiserAffiche(a, proprio),
    animationAffiche: serialiserAnimation(animAffiche, proprio),
    animationLieu: animLieu ? serialiserAnimation(animLieu, proprio) : null,
    lieu: serialiserLieu(lieu),
    proprietaire: partenaire?.nom_structure ?? 'Ville de Montbéliard',
    animationLieuActive: animLieu ? animationActive(animLieu) : false,
    cible,
  })
})

/** Statistique anonyme : scan de QR code ou lancement d'animation, arrondie à l'heure (BF-28). */
routesPublic.post('/statistiques', limiteStatistiques, valider(schemaStatistique), async (req, res) => {
  const s = req.body as { type: 'SCAN' | 'LANCEMENT'; afficheId?: number; animationId?: number; declencheur?: 'AFFICHE' | 'MONUMENT' | 'MANUEL' }
  if (!s.afficheId && !s.animationId) throw new ErreurApi(400, 'Contenu manquant.')
  await prisma.statistique.create({
    data: { type: s.type, affiche_id: s.afficheId ?? null, animation_id: s.animationId ?? null, declencheur: s.type === 'LANCEMENT' ? (s.declencheur ?? null) : null, heure: heureArrondie() },
  })
  res.status(204).end()
})

/**
 * Signalement anonyme (BF-45 à BF-51) : aucune identité enregistrée, preuve ALTCHA, 5 par heure.
 * Les agents et le partenaire concerné sont prévenus par mail (BF-50, BNF-26).
 */
routesPublic.post('/signalements', limiteSignalements, valider(schemaSignalement), async (req, res) => {
  const s = req.body as { afficheId?: number; animationId?: number; motif: 'ILLICITE' | 'TROMPEUR' | 'CHOQUANT' | 'PARTISAN' | 'ATTEINTE_DROITS' | 'AUTRE'; commentaire: string; altcha: string }
  await verifierAltcha(s.altcha)
  const contenu = s.afficheId
    ? await prisma.affiche.findUnique({ where: { id: s.afficheId }, select: { nom: true, proprietaire_id: true } })
    : await prisma.animation.findUnique({ where: { id: s.animationId! }, select: { titre: true, proprietaire_id: true } })
  if (!contenu) throw introuvable('Contenu introuvable.')
  const nom = 'nom' in contenu ? contenu.nom : contenu.titre
  const signalement = await prisma.$transaction(async (tx) => {
    const cree = await tx.signalement.create({
      data: { affiche_id: s.afficheId ?? null, animation_id: s.animationId ?? null, motif: s.motif, commentaire: s.commentaire || null },
    })
    await journaliser(VISITEUR_ANONYME, 'SIGNALEMENT', s.afficheId ? 'Affiche' : 'Animation', s.afficheId ?? s.animationId!, nom, { motif: s.motif }, tx)
    return cree
  })
  notifierAgents(`Nouveau signalement : ${nom}`, `Un visiteur a signalé « ${nom} » (motif : ${s.motif.toLowerCase()}). Consultez la file des signalements.`)
  notifierCompte(
    contenu.proprietaire_id,
    `Signalement sur « ${nom} »`,
    `Votre contenu « ${nom} » a été signalé (motif : ${s.motif.toLowerCase()}).${s.commentaire ? `\nCommentaire : « ${s.commentaire} »` : ''}\nLe contenu reste diffusé pendant l’examen par la mairie.`,
  )
  res.status(201).json({ id: String(signalement.id) })
})
