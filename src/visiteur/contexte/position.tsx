import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Coordonnees } from '../../commun/geo'
import { fusionner, type PositionFiltree } from './filtrePosition'

// Position du visiteur : demandée juste avant usage (BF-04), suivie avec watchPosition,
// jamais envoyée ni enregistrée (BNF-09). Une position simulée sert aux démonstrations.

export type EtatPosition = 'inconnu' | 'demande' | 'accorde' | 'refuse' | 'indisponible'

/** Dernière mesure brute du GPS (non lissée), pour la réalité augmentée. */
export interface MesureGps {
  coords: Coordonnees
  /** Précision annoncée par le téléphone (m, rayon à 68 %). */
  precisionM: number
  /** Instant de réception (horloge de performance.now()) : associe la mesure à la pose de la caméra. */
  instant: number
}

// Les mesures sont fusionnées par un filtre de Kalman (filtrePosition.ts) : point stable et précis.

/**
 * Position « approximative » d'Android (autorisation sans « position exacte ») : précision de l'ordre du
 * kilomètre, position volontairement décalée. Signalée si aucune mesure n'est meilleure que ce seuil…
 */
const SEUIL_APPROXIMATIF_M = 300
/** … pendant ce délai après la première mesure. */
const DELAI_APPROXIMATIF_MS = 20_000

interface ContextePosition {
  etat: EtatPosition
  coords: Coordonnees | null
  /** Précision de la position en mètres (rayon à 68 %), utile au placement GPS en réalité augmentée. */
  precisionM: number | null
  /**
   * Dernière mesure brute du GPS. La réalité augmentée l'utilise à la place de la position lissée : elle a
   * son propre modèle de mouvement (le SLAM), et un lissage de plus retarderait la position quand le
   * visiteur marche et sous-estimerait son erreur (mesures comptées plusieurs fois).
   */
  mesure: MesureGps | null
  /** Le téléphone ne donne qu'une position approximative (réglage « position exacte » désactivé). */
  approximative: boolean
  simulee: boolean
  /** Demande la position réelle (et quitte la position simulée de démonstration). */
  demander: () => void
  /**
   * Demande une mesure GPS fraîche, précise, tout de suite : immobile, le téléphone n'en envoie presque
   * plus par le suivi (watchPosition). Utilisé par la réalité augmentée en attendant une position précise.
   */
  rafraichir: () => void
  simuler: (c: Coordonnees | null) => void
}

const Contexte = createContext<ContextePosition | null>(null)

export function FournisseurPosition({ children }: { children: ReactNode }) {
  const [etat, setEtat] = useState<EtatPosition>('inconnu')
  const [coords, setCoords] = useState<Coordonnees | null>(null)
  const [precisionM, setPrecisionM] = useState<number | null>(null)
  const [mesure, setMesure] = useState<MesureGps | null>(null)
  const [simulee, setSimulee] = useState<Coordonnees | null>(null)
  const surveillance = useRef<number | null>(null)
  const dejaLocalise = useRef(false)
  /** Position estimée par le filtre (degrés), sa variance (m²) et l'heure de la dernière mesure. */
  const filtre = useRef<PositionFiltree | null>(null)
  /** Meilleure précision reçue et heure de la première mesure (détection de la position approximative). */
  const qualite = useRef<{ meilleure: number; premiere: number } | null>(null)
  const [approximative, setApproximative] = useState(false)

  const arreter = useCallback(() => {
    if (surveillance.current !== null) navigator.geolocation.clearWatch(surveillance.current)
    surveillance.current = null
  }, [])

  /** Nouvelle mesure, fusionnée avec la position estimée (filtre de Kalman). */
  const recevoir = useCallback((p: GeolocationPosition) => {
    const precision = Math.max(1, p.coords.accuracy || 1)
    const heure = p.timestamp || Date.now()
    const f = fusionner(filtre.current, { latitude: p.coords.latitude, longitude: p.coords.longitude, precision, heure })
    if (!f) return // mesure en cache, plus ancienne que la position estimée
    filtre.current = f
    // Position approximative d'Android : jamais mieux qu'une centaine de mètres.
    if (!qualite.current)
      // Vérifiée aussi sans nouvelle mesure (le téléphone n'en envoie guère quand le visiteur ne bouge pas).
      window.setTimeout(() => setApproximative((qualite.current?.meilleure ?? 0) >= SEUIL_APPROXIMATIF_M), DELAI_APPROXIMATIF_MS)
    const q = (qualite.current ??= { meilleure: precision, premiere: heure })
    q.meilleure = Math.min(q.meilleure, precision)
    setApproximative(q.meilleure >= SEUIL_APPROXIMATIF_M && heure - q.premiere >= DELAI_APPROXIMATIF_MS)
    dejaLocalise.current = true
    setEtat('accorde')
    setCoords({ latitude: f.latitude, longitude: f.longitude })
    // Précision publiée : jamais meilleure que celle annoncée par le téléphone pour sa dernière mesure. Le
    // filtre suppose des erreurs indépendantes d'une seconde à l'autre ; en ville, elles persistent une
    // dizaine de secondes (façades) : sa variance annonçait ±5 m pour des mesures à ±10 m, et le halo de
    // la carte restait caché jusqu'à ±21 m annoncés.
    setPrecisionM(Math.max(Math.sqrt(f.variance), precision))
    setMesure({ coords: { latitude: p.coords.latitude, longitude: p.coords.longitude }, precisionM: precision, instant: performance.now() })
  }, [])

  const demarrer = useCallback(() => {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      // La géolocalisation n'existe qu'en HTTPS (ou sur localhost).
      setEtat('indisponible')
      return
    }
    if (surveillance.current !== null) return
    if (!dejaLocalise.current) setEtat('demande')
    const echec = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setEtat('refuse')
        arreter()
        return
      }
      // Délai dépassé ou signal GPS absent : le suivi continue (le GPS peut revenir), on ne signale
      // l'échec que si aucune position n'a encore été obtenue.
      if (!dejaLocalise.current) setEtat('indisponible')
    }
    // Première position rapide (réseau / Wi-Fi), puis suivi précis par GPS, toujours avec des mesures fraîches.
    navigator.geolocation.getCurrentPosition(recevoir, () => {}, { enableHighAccuracy: false, maximumAge: 30_000, timeout: 8000 })
    surveillance.current = navigator.geolocation.watchPosition(recevoir, echec, { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 })
  }, [recevoir, arreter])

  /** Nouvel essai demandé par le visiteur : on relance le suivi et on quitte la position de démonstration. */
  const demander = useCallback(() => {
    setSimulee(null)
    if (etat === 'refuse' || etat === 'indisponible') arreter()
    demarrer()
  }, [etat, arreter, demarrer])

  // Si l'autorisation a déjà été donnée lors d'une visite précédente, on reprend le suivi sans redemander ;
  // si le visiteur l'accorde ensuite dans les réglages du navigateur, le suivi démarre aussitôt.
  useEffect(() => {
    let annule = false
    let statut: PermissionStatus | null = null
    const appliquer = () => {
      if (annule || !statut) return
      if (statut.state === 'granted') demarrer()
      if (statut.state === 'denied') {
        arreter()
        setEtat('refuse')
      }
    }
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((r) => {
        statut = r
        appliquer()
        r.addEventListener('change', appliquer)
      })
      .catch(() => {})
    return () => {
      annule = true
      statut?.removeEventListener('change', appliquer)
    }
  }, [demarrer, arreter])

  useEffect(() => arreter, [arreter])

  const enCours = useRef(false)
  const rafraichir = useCallback(() => {
    if (enCours.current || surveillance.current === null || !('geolocation' in navigator)) return
    enCours.current = true
    navigator.geolocation.getCurrentPosition(
      (p) => {
        enCours.current = false
        recevoir(p)
      },
      () => {
        enCours.current = false
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 },
    )
  }, [recevoir])

  const valeur = useMemo<ContextePosition>(
    () => ({
      etat: simulee ? 'accorde' : etat,
      coords: simulee ?? coords,
      precisionM: simulee ? 5 : precisionM,
      mesure: simulee ? { coords: simulee, precisionM: 5, instant: 0 } : mesure,
      approximative: !simulee && approximative,
      simulee: !!simulee,
      demander,
      rafraichir,
      simuler: setSimulee,
    }),
    [etat, coords, precisionM, mesure, approximative, simulee, demander, rafraichir],
  )

  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>
}

// eslint-disable-next-line react/only-export-components
export function usePosition() {
  const c = useContext(Contexte)
  if (!c) throw new Error('usePosition doit être utilisé dans FournisseurPosition')
  return c
}
