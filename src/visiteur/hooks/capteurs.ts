import { useEffect, useRef, useState } from 'react'
import { objectifPrincipal } from '../ra/objectif'

/** Le moteur 8th Wall exige iOS 16.4 au minimum (section 9.1) ; un iPad en mode bureau n'indique pas sa version. */
export function iosCompatible(ua = navigator.userAgent): boolean {
  const ios = /(?:iPhone|iPad|iPod).*? OS (\d+)_(\d+)/.exec(ua)
  if (!ios) return true
  const [majeure, mineure] = [Number(ios[1]), Number(ios[2])]
  return majeure > 16 || (majeure === 16 && mineure >= 4)
}

/** Teste au démarrage caméra, WebGL, WebAssembly et la version d'iOS (useCompatibilite). */
export function useCompatibilite() {
  const [resultat] = useState(() => {
    let webgl = false
    try {
      const c = document.createElement('canvas')
      webgl = !!(c.getContext('webgl2') || c.getContext('webgl'))
    } catch {
      webgl = false
    }
    const wasm = typeof WebAssembly === 'object'
    const camera = !!navigator.mediaDevices?.getUserMedia
    const ios = iosCompatible()
    return { webgl, wasm, camera, ios, compatible: webgl && wasm && camera && ios }
  })
  return resultat
}

/** Suit l'état du réseau (BNF-06). */
export function useEnLigne() {
  const [enLigne, setEnLigne] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setEnLigne(true)
    const off = () => setEnLigne(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return enLigne
}

export type EtatCamera = 'attente' | 'demande' | 'active' | 'refusee' | 'absente'

/**
 * Champ le plus large de la caméra : certains téléphones démarrent avec un zoom matériel au-dessus de son
 * minimum (image « zoomée » : retours). Il est ramené au minimum ; c'est ensuite au visiteur de zoomer.
 */
export function dezoomerCamera(piste: MediaStreamTrack | undefined) {
  const capacites = piste?.getCapabilities?.() as (MediaTrackCapabilities & { zoom?: { min: number; max: number } }) | undefined
  if (!piste || !capacites?.zoom || typeof capacites.zoom.min !== 'number') return
  void piste.applyConstraints({ advanced: [{ zoom: capacites.zoom.min } as MediaTrackConstraintSet] }).catch(() => {})
}

/**
 * Ouvre la caméra arrière (getUserMedia) au moment de viser, et la libère en quittant. L'image est
 * demandée en 4:3, le format du capteur : un format 16:9 en recadre les côtés en portrait (champ plus
 * étroit, image qui paraît zoomée).
 */
export function useCamera(actif: boolean) {
  const [etat, setEtat] = useState<EtatCamera>('attente')
  const [flux, setFlux] = useState<MediaStream | null>(null)

  useEffect(() => {
    if (!actif) return
    let annule = false
    let courant: MediaStream | null = null
    if (!navigator.mediaDevices?.getUserMedia) {
      setEtat('absente')
      return
    }
    setEtat('demande')
    const format = { width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 } }
    const ouvrir = (video: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ video, audio: false })
    // Objectif principal « 1× » (et non un téléobjectif ou objectif secondaire, image zoomée).
    objectifPrincipal()
      .then((objectif) =>
        objectif ? ouvrir({ ...format, deviceId: { exact: objectif } }).catch(() => ouvrir({ ...format, facingMode: { ideal: 'environment' } })) : ouvrir({ ...format, facingMode: { ideal: 'environment' } }),
      )
      .then((s) => {
        if (annule) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        dezoomerCamera(s.getVideoTracks()[0])
        courant = s
        setFlux(s)
        setEtat('active')
      })
      .catch((e: DOMException) => {
        if (annule) return
        setEtat(e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'refusee' : 'absente')
      })
    return () => {
      annule = true
      courant?.getTracks().forEach((t) => t.stop())
      setFlux(null)
    }
  }, [actif])

  return { etat, flux }
}

/** Mesure la luminosité moyenne de l'image dans le téléphone (useLuminosite) : rien n'est envoyé. */
export function useLuminosite(video: HTMLVideoElement | null, actif: boolean) {
  const [sombre, setSombre] = useState(false)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    if (!video || !actif) return
    canvas.current ??= document.createElement('canvas')
    const c = canvas.current
    c.width = 32
    c.height = 24
    const ctx = c.getContext('2d', { willReadFrequently: true })
    const id = window.setInterval(() => {
      if (!ctx || video.readyState < 2) return
      ctx.drawImage(video, 0, 0, 32, 24)
      const d = ctx.getImageData(0, 0, 32, 24).data
      let somme = 0
      for (let i = 0; i < d.length; i += 4) somme += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
      setSombre(somme / (d.length / 4) < 38)
    }, 2000)
    return () => window.clearInterval(id)
  }, [video, actif])
  return sombre
}
