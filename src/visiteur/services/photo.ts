// Photo de l'expérience (BF-11) : uniquement l'image de la caméra et l'animation 3D, sans texte ni décor,
// avec tout le champ de la caméra (aucun recadrage). La photo reste dans le téléphone : jamais envoyée.

/** Image source et rectangle (pixels de l'écran) où elle est affichée. */
interface Calque {
  source: CanvasImageSource
  largeur: number
  hauteur: number
}

/** Dimensions intrinsèques d'une image, d'une vidéo ou d'un canevas. */
function dimensions(s: CanvasImageSource): [number, number] {
  if (s instanceof HTMLVideoElement) return [s.videoWidth, s.videoHeight]
  if (s instanceof HTMLImageElement) return [s.naturalWidth, s.naturalHeight]
  if (s instanceof HTMLCanvasElement) return [s.width, s.height]
  return [0, 0]
}

/**
 * Photo sans moteur de RA : l'image de la caméra (affichée en entier, centrée dans la vue) et, par-dessus,
 * le canevas Three.js du modèle (qui couvre toute la vue). Le résultat a les proportions de la caméra.
 * `vue` : taille de la zone d'affichage à l'écran ; `zoom` : agrandissement choisi par le visiteur ;
 * `couvre` : image affichée en remplissant la vue (visuel du lieu de l'aperçu simulé).
 */
export function photoAnimation(fond: CanvasImageSource | null, modele: HTMLCanvasElement | null, vue: { largeur: number; hauteur: number }, zoom = 1, couvre = false): string | null {
  if (!fond) return null
  const [sl, sh] = dimensions(fond)
  if (!sl || !sh || !vue.largeur || !vue.hauteur) return null
  // Rectangle de l'image de la caméra dans la vue (tout le champ visible, puis zoom centré).
  const ech = (couvre ? Math.max : Math.min)(vue.largeur / sl, vue.hauteur / sh) * Math.max(1, zoom)
  const rect = { l: sl * ech, h: sh * ech, x: (vue.largeur - sl * ech) / 2, y: (vue.hauteur - sh * ech) / 2 }
  // Partie visible de ce rectangle (le zoom peut le faire déborder de la vue).
  const x0 = Math.max(0, rect.x)
  const y0 = Math.max(0, rect.y)
  const x1 = Math.min(vue.largeur, rect.x + rect.l)
  const y1 = Math.min(vue.hauteur, rect.y + rect.h)
  // Résolution de sortie : celle de la caméra, et au moins celle de l'écran (petit visuel de l'aperçu).
  const k = Math.max(sl / rect.l, Math.min(2, window.devicePixelRatio || 1))
  const c = document.createElement('canvas')
  c.width = Math.round((x1 - x0) * k)
  c.height = Math.round((y1 - y0) * k)
  const ctx = c.getContext('2d')
  if (!ctx) return null
  dessiner(ctx, { source: fond, largeur: sl, hauteur: sh }, { x: (rect.x - x0) * k, y: (rect.y - y0) * k, l: rect.l * k, h: rect.h * k })
  if (modele?.width) dessiner(ctx, { source: modele, largeur: modele.width, hauteur: modele.height }, { x: -x0 * k, y: -y0 * k, l: vue.largeur * k, h: vue.hauteur * k })
  return c.toDataURL('image/jpeg', 0.92)
}

function dessiner(ctx: CanvasRenderingContext2D, calque: Calque, cible: { x: number; y: number; l: number; h: number }) {
  ctx.drawImage(calque.source, 0, 0, calque.largeur, calque.hauteur, cible.x, cible.y, cible.l, cible.h)
}

export async function partagerPhoto(dataUrl: string, titre: string): Promise<boolean> {
  try {
    const blob = await (await fetch(dataUrl)).blob()
    const fichier = new File([blob], 'montbeliard-ra.jpg', { type: 'image/jpeg' })
    if (navigator.canShare?.({ files: [fichier] })) {
      await navigator.share({ files: [fichier], title: titre })
      return true
    }
  } catch {
    /* partage annulé ou indisponible */
  }
  return false
}
