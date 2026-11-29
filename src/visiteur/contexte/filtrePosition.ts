// Filtre de Kalman de la position du visiteur (comme les applications de navigation) : chaque mesure est
// fusionnée avec la position estimée, en proportion de sa précision et de la distance que le visiteur a pu
// parcourir depuis. Le point ne tremble plus au gré des écarts du GPS, une mesure médiocre (réseau,
// intérieur) ne le fait plus sauter, et il suit le visiteur qui marche (au lieu de rester figé sur une
// ancienne bonne mesure). Calcul fait dans le téléphone : rien n'est envoyé.
import { distanceM, type Coordonnees } from '../../commun/geo'

/** Vitesse de déplacement prise en compte entre deux mesures (m/s) : marche rapide. */
const VITESSE_M_S = 3
/** Mesure incompatible avec la position estimée (au-delà de ce nombre d'écarts types) : nouveau départ. */
const ECARTS_SAUT = 3

export interface PositionFiltree extends Coordonnees {
  /** Variance de la position estimée (m²) : la précision est sa racine. */
  variance: number
  /** Heure de la dernière mesure (ms). */
  heure: number
}

export interface Mesure extends Coordonnees {
  /** Précision annoncée par le téléphone (m, rayon à 68 %). */
  precision: number
  heure: number
}

/** Nouvelle position estimée après la mesure `m` ; null si la mesure est plus ancienne que l'estimation. */
export function fusionner(f: PositionFiltree | null, m: Mesure): PositionFiltree | null {
  const precision = Math.max(1, m.precision || 1)
  if (!f) return { latitude: m.latitude, longitude: m.longitude, variance: precision ** 2, heure: m.heure }
  // Mesure en cache, plus ancienne que la position estimée : ignorée.
  if (m.heure < f.heure - 1000) return null
  // Incertitude accrue par le déplacement possible depuis la dernière mesure.
  const dt = Math.max(0, m.heure - f.heure) / 1000
  const variance = f.variance + (VITESSE_M_S * dt) ** 2
  const heure = Math.max(f.heure, m.heure)
  // Saut incompatible avec l'estimation (trajet en voiture, retour du GPS après une coupure) : nouveau départ.
  if (distanceM(f, m) > ECARTS_SAUT * Math.sqrt(variance + precision ** 2))
    return { latitude: m.latitude, longitude: m.longitude, variance: precision ** 2, heure }
  const k = variance / (variance + precision ** 2)
  return {
    latitude: f.latitude + k * (m.latitude - f.latitude),
    longitude: f.longitude + k * (m.longitude - f.longitude),
    variance: variance * (1 - k),
    heure,
  }
}
