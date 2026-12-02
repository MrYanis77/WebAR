// AR Quick Look : la réalité augmentée intégrée à iOS (iPhone, iPad), pour Safari qui n'a pas de WebXR AR.
//
// Module léger (sans Three.js) : il dit seulement si Quick Look est disponible et l'ouvre. Le fichier
// USDZ qu'il demande n'est jamais importé par l'éditeur : il est créé dans le téléphone à partir du
// modèle GLB de l'animation (ra/usdz.ts, chargé à la demande).
//
// Android n'est pas concerné : sur Chrome Android, `rel="ar"` n'est pas reconnu, donc rien ne s'affiche
// et rien n'est téléchargé ; sa réalité augmentée reste WebXR (ARCore) ou 8th Wall.
import type { Animation } from '../../commun/types'

let disponible: boolean | null = null

/**
 * Quick Look utilisable : seul Safari sur iOS / iPadOS reconnaît les liens `<a rel="ar">` (test recommandé
 * par Apple, le même que celui de <model-viewer>). Faux sur Android et sur ordinateur.
 */
export function quickLookDisponible(): boolean {
  if (disponible === null) {
    try {
      disponible = typeof document !== 'undefined' && document.createElement('a').relList.supports('ar')
    } catch {
      disponible = false
    }
  }
  return disponible
}

/** Fichiers déjà convertis (un par animation et par taille) : une seule conversion par visite. */
const caches = new Map<string, Promise<Blob>>()

/**
 * USDZ de l'animation, créé à partir de son GLB (préparation lancée à l'ouverture de la vue RA pour que
 * le bouton ouvre Quick Look aussitôt). `tailleM` : plus grande dimension du modèle, en mètres.
 */
export function preparerUsdz(animation: Animation, tailleM: number): Promise<Blob> {
  const url = animation.modeleUrl
  if (!url) return Promise.reject(new Error('Animation sans modèle 3D'))
  const cle = `${animation.id}|${url}|${tailleM}|${JSON.stringify(animation.reglages3d ?? {})}|${animation.clipIndice ?? ''}`
  let p = caches.get(cle)
  if (!p) {
    p = import('./usdz').then(({ glbVersUsdz }) => glbVersUsdz(url, animation, tailleM))
    p.catch(() => caches.delete(cle))
    caches.set(cle, p)
  }
  return p
}

/**
 * Ouvre le fichier dans Quick Look. À appeler dans le clic du visiteur. Le lien doit contenir une image
 * (exigence d'iOS) ; l'attribut `download` permet à Safari d'ouvrir un fichier `blob:`.
 */
export function ouvrirQuickLook(usdz: Blob, titre: string) {
  const url = URL.createObjectURL(usdz)
  const lien = document.createElement('a')
  lien.rel = 'ar'
  lien.href = `${url}#allowsContentScaling=1`
  lien.download = `${titre.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'spectacle'}.usdz`
  lien.appendChild(document.createElement('img'))
  lien.style.display = 'none'
  document.body.appendChild(lien)
  lien.click()
  lien.remove()
  // Quick Look a lu le fichier : l'adresse peut être libérée un peu plus tard.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
