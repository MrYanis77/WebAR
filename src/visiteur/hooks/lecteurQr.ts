import { useEffect, useRef } from 'react'

/** Intervalle entre deux analyses de l'image (ms) : assez rapide pour un scan fluide, léger pour la batterie. */
const INTERVALLE_MS = 250
/** Largeur maximale de l'image analysée (px) : un QR code d'affiche reste lisible, le calcul reste rapide. */
const LARGEUR_ANALYSE = 640

type Detecteur = (source: HTMLVideoElement, toile: HTMLCanvasElement) => Promise<string | null>

interface BarcodeDetectorNatif {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>
}
type ConstructeurBarcodeDetector = (new (options: { formats: string[] }) => BarcodeDetectorNatif) & {
  getSupportedFormats?: () => Promise<string[]>
}

/**
 * Détecteur de QR codes : celui du navigateur (Chrome Android) s'il existe, sinon jsQR (Safari iPhone),
 * chargé seulement à l'ouverture du scanner.
 */
async function creerDetecteur(): Promise<Detecteur> {
  const Natif = (window as unknown as { BarcodeDetector?: ConstructeurBarcodeDetector }).BarcodeDetector
  if (Natif) {
    try {
      const formats = (await Natif.getSupportedFormats?.()) ?? ['qr_code']
      if (formats.includes('qr_code')) {
        const detecteur = new Natif({ formats: ['qr_code'] })
        return async (video) => (await detecteur.detect(video))[0]?.rawValue ?? null
      }
    } catch {
      /* détecteur natif inutilisable : jsQR prend le relais */
    }
  }
  const { default: jsQR } = await import('jsqr')
  return async (video, toile) => {
    const echelle = Math.min(1, LARGEUR_ANALYSE / video.videoWidth)
    const l = Math.round(video.videoWidth * echelle)
    const h = Math.round(video.videoHeight * echelle)
    if (!l || !h) return null
    toile.width = l
    toile.height = h
    const ctx = toile.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, l, h)
    const image = ctx.getImageData(0, 0, l, h)
    return jsQR(image.data, l, h, { inversionAttempts: 'dontInvert' })?.data ?? null
  }
}

/**
 * Lit en continu les QR codes visibles dans la vidéo de la caméra et appelle `onLu` avec leur contenu
 * (une seule fois par contenu tant qu'il reste devant la caméra).
 */
export function useLecteurQr(video: HTMLVideoElement | null, actif: boolean, onLu: (texte: string) => void) {
  const rappel = useRef(onLu)
  useEffect(() => {
    rappel.current = onLu
  })

  useEffect(() => {
    if (!video || !actif) return
    let arrete = false
    let minuteur = 0
    let dernier: string | null = null
    const toile = document.createElement('canvas')

    void creerDetecteur().then((detecter) => {
      const analyser = async () => {
        if (arrete) return
        if (video.readyState >= 2 && video.videoWidth > 0) {
          try {
            const texte = await detecter(video, toile)
            if (texte && texte !== dernier && !arrete) rappel.current(texte)
            dernier = texte
          } catch {
            /* image illisible : on réessaie à l'analyse suivante */
          }
        }
        if (!arrete) minuteur = window.setTimeout(analyser, INTERVALLE_MS)
      }
      void analyser()
    })

    return () => {
      arrete = true
      window.clearTimeout(minuteur)
    }
  }, [video, actif])
}

/**
 * Chemin de l'application ouvert par un QR code d'affiche (« https://…/a/<code> » → « /a/<code> »),
 * quel que soit le domaine encodé (production, réseau local de développement). null pour un autre QR code.
 */
export function cheminAffiche(texte: string): string | null {
  try {
    const url = new URL(texte.trim())
    const m = url.pathname.match(/\/a\/([A-Za-z0-9_-]+)\/?$/)
    return m ? `/a/${m[1]}` : null
  } catch {
    return null
  }
}
