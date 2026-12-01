// Vérification d'une adresse e-mail à l'inscription (audit du 01/12) : son domaine doit pouvoir recevoir
// du courrier (enregistrement MX, ou à défaut une adresse A/AAAA). On ne contacte pas la boîte elle-même :
// la plupart des serveurs refusent cette vérification. Un DNS injoignable ne bloque pas l'inscription.
import { promises as dns } from 'node:dns'
import { config } from '../config.js'

const DELAI_MS = 4000
const cache = new Map<string, { ok: boolean; le: number }>()

async function avecDelai<T>(p: Promise<T>): Promise<T> {
  let minuteur: NodeJS.Timeout | undefined
  try {
    return await Promise.race([p, new Promise<T>((_, ko) => (minuteur = setTimeout(() => ko(Object.assign(new Error('délai'), { code: 'ETIMEOUT' })), DELAI_MS)))])
  } finally {
    clearTimeout(minuteur)
  }
}

const absent = (e: unknown) => ['ENOTFOUND', 'ENODATA', 'ENODOMAIN', 'NXDOMAIN'].includes((e as { code?: string }).code ?? '')

/** true si le domaine de l'adresse reçoit du courrier (ou si le DNS ne répond pas : on ne bloque pas). */
export async function domaineEmailValide(email: string): Promise<boolean> {
  if (config.test) return true
  const domaine = email.split('@')[1]?.toLowerCase()
  if (!domaine || !domaine.includes('.')) return false
  const connu = cache.get(domaine)
  if (connu && Date.now() - connu.le < 60 * 60 * 1000) return connu.ok
  let ok: boolean
  try {
    const mx = await avecDelai(dns.resolveMx(domaine))
    ok = mx.some((m) => m.exchange && m.exchange !== '.')
  } catch (e) {
    if (!absent(e)) return true
    try {
      ok = (await avecDelai(dns.resolve(domaine))).length > 0
    } catch (e2) {
      ok = !absent(e2)
    }
  }
  cache.set(domaine, { ok, le: Date.now() })
  return ok
}
