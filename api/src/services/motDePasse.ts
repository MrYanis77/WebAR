// Mots de passe : hachage Argon2id et liens « choisir un mot de passe » envoyés par mail (mot de passe
// oublié, compte créé par un agent). Le lien porte un jeton aléatoire de 256 bits ; la base n'en garde
// que l'empreinte SHA-256 et une date d'expiration. Un lien ne sert qu'une fois.
import argon2 from 'argon2'
import { createHash, randomBytes } from 'node:crypto'
import { prisma } from '../db.js'
import { lienApplication } from './notifications.js'

export const hacher = (motDePasse: string) => argon2.hash(motDePasse, { type: argon2.argon2id })
export const empreinteJeton = (jeton: string) => createHash('sha256').update(jeton).digest('hex')

/** Crée un lien de réinitialisation pour le compte (le précédent est remplacé) ; renvoie son adresse. */
export async function creerLienMotDePasse(compteId: number, dureeMs: number): Promise<string> {
  const jeton = randomBytes(32).toString('base64url')
  await prisma.compte.update({ where: { id: compteId }, data: { jeton_reinit_hash: empreinteJeton(jeton), jeton_reinit_expire: new Date(Date.now() + dureeMs) } })
  return lienApplication(`/backoffice/reinitialisation?jeton=${jeton}`)
}

export const UNE_HEURE = 60 * 60 * 1000
export const SEPT_JOURS = 7 * 24 * UNE_HEURE
