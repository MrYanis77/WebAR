// Service « notifications » : tous les mails de l'application (inscription, connexion, mot de passe oublié,
// modification du compte, décisions, alertes des agents), envoyés par le relais SMTP de Brevo en
// production (Mailpit en local). L'envoi passe par la file de traitements, avec un nouvel essai en cas
// d'échec (BNF-26) ; chaque mail part en texte brut et en HTML.
import nodemailer from 'nodemailer'
import { config } from '../config.js'
import { prisma } from '../db.js'
import { journalApi } from '../journaux.js'
import { ajouterTraitement } from './file.js'

/**
 * Transport SMTP. Avec un identifiant (Brevo) : connexion chiffrée, STARTTLS sur le port 587 ou TLS direct
 * sur le port 465. Sans identifiant (Mailpit local) : SMTP simple.
 */
const transport = config.test
  ? nodemailer.createTransport({ jsonTransport: true })
  : config.smtp.utilisateur
    ? nodemailer.createTransport({
        host: config.smtp.hote,
        port: config.smtp.port,
        secure: config.smtp.port === 465,
        requireTLS: config.smtp.port !== 465,
        auth: { user: config.smtp.utilisateur, pass: config.smtp.motDePasse },
      })
    : nodemailer.createTransport({ host: config.smtp.hote, port: config.smtp.port, secure: false, ignoreTLS: true })

/** Mails « envoyés » pendant les tests automatiques (transport JSON, aucun serveur SMTP). */
export const mailsDeTest: { destinataire: string; sujet: string; texte: string; lien?: string }[] = []

/** Bouton d'action du mail (lien vers l'application). */
export interface LienMail {
  libelle: string
  url: string
}

const echapper = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Version HTML sobre du mail : en-tête Mira, paragraphes, bouton facultatif, pied de page. */
function enHtml(texte: string, lien?: LienMail) {
  const paragraphes = texte
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.55">${echapper(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
  const bouton = lien
    ? `<p style="margin:22px 0"><a href="${echapper(lien.url)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#7a1f2e;color:#fff;text-decoration:none;font-weight:600">${echapper(lien.libelle)}</a></p><p style="margin:0 0 14px;color:#6b6760;font-size:12.5px">Si le bouton ne fonctionne pas, copiez ce lien : ${echapper(lien.url)}</p>`
    : ''
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#1e2024"><div style="max-width:560px;margin:0 auto;padding:28px 18px"><div style="font-size:22px;font-weight:700;color:#7a1f2e;letter-spacing:1px;margin-bottom:18px">MIRA</div><div style="background:#fff;border-radius:14px;padding:24px 22px;font-size:15px">${paragraphes}${bouton}</div><p style="color:#8a857d;font-size:12px;margin-top:16px">Mail automatique envoyé par Mira, merci de ne pas y répondre.</p></div></body></html>`
}

async function envoyer(destinataire: string, sujet: string, texte: string, lien?: LienMail, essai = 1): Promise<boolean> {
  const corps = lien ? `${texte}\n\n${lien.libelle} : ${lien.url}` : texte
  try {
    await transport.sendMail({ from: config.smtp.expediteur, to: destinataire, subject: sujet, text: corps, html: enHtml(texte, lien) })
    if (config.test) mailsDeTest.push({ destinataire, sujet, texte, lien: lien?.url })
    return true
  } catch (e) {
    if (essai < 3) {
      await new Promise((r) => setTimeout(r, 2000 * essai))
      return envoyer(destinataire, sujet, texte, lien, essai + 1)
    }
    // Sans serveur SMTP joignable, le mail est consigné dans les journaux du serveur.
    journalApi.warn({ destinataire, sujet, erreur: (e as Error).message }, 'Mail non envoyé')
    return false
  }
}

/** Adresse d'une page de l'application, pour les liens des mails. */
export const lienApplication = (chemin: string) => `${config.urlFront.replace(/\/$/, '')}${chemin}`

/** Mail à un compte (partenaire ou agent), envoyé en tâche de fond. */
export function notifierCompte(compteId: number, sujet: string, texte: string, lien?: LienMail) {
  ajouterTraitement(`mail:${compteId}:${sujet}`, async () => {
    const c = await prisma.compte.findUnique({ where: { id: compteId }, select: { email: true, nom_affiche: true } })
    if (c) await envoyer(c.email, sujet, `Bonjour ${c.nom_affiche},\n\n${texte}\n\n— Mira`, lien)
  })
}

/** Mail à une adresse précise (ancienne adresse après un changement, compte qui vient d'être créé…). */
export function notifierAdresse(email: string, nom: string, sujet: string, texte: string, lien?: LienMail) {
  ajouterTraitement(`mail:${email}:${sujet}`, async () => {
    await envoyer(email, sujet, `Bonjour ${nom},\n\n${texte}\n\n— Mira`, lien)
  })
}

/** Mail à tous les agents vérifiés (nouveau signalement, inscription à vérifier, spectacle proposé…). */
export function notifierAgents(sujet: string, texte: string, lien?: LienMail) {
  ajouterTraitement(`mail:agents:${sujet}`, async () => {
    const agents = await prisma.compte.findMany({ where: { role: 'AGENT', statut: 'VERIFIE' }, select: { email: true } })
    for (const a of agents) await envoyer(a.email, sujet, `${texte}\n\n— Mira`, lien)
  })
}

/**
 * Code de connexion d'un agent (double authentification, BNF-10). Envoyé tout de suite, sans passer
 * par la file : l'agent attend ce mail pour se connecter. Renvoie false si le serveur SMTP est injoignable.
 */
export async function envoyerCodeConnexion(email: string, nom: string, code: string, validiteMin: number): Promise<boolean> {
  const sujet = `Code de connexion : ${code}`
  const texte = `Bonjour ${nom},\n\nVotre code de connexion au back-office est : ${code}\nIl est valable ${validiteMin} minutes et ne sert qu'une fois.\n\nSi vous n'êtes pas à l'origine de cette connexion, changez votre mot de passe et prévenez le service informatique.\n\n— Mira`
  try {
    await transport.sendMail({ from: config.smtp.expediteur, to: email, subject: sujet, text: texte, html: enHtml(texte) })
    if (config.test) mailsDeTest.push({ destinataire: email, sujet, texte })
    return true
  } catch (e) {
    // Hors production uniquement : le code est écrit dans les journaux pour pouvoir tester sans Mailpit.
    if (!config.production) journalApi.warn({ destinataire: email, code }, 'Mail du code de connexion non envoyé (SMTP injoignable) — code affiché pour le développement')
    else journalApi.error({ destinataire: email, erreur: (e as Error).message }, 'Mail du code de connexion non envoyé')
    return config.production ? false : true
  }
}
