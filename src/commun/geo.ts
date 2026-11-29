// Calculs de position faits dans le téléphone : aucune position n'est envoyée au serveur (BNF-09).

export interface Coordonnees {
  latitude: number
  longitude: number
}

const R = 6_371_000

export function distanceM(a: Coordonnees, b: Coordonnees): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.latitude - a.latitude)
  const dLon = rad(b.longitude - a.longitude)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Marge maximale (m) ajoutée au rayon d'un lieu pour l'imprécision du GPS. */
const MARGE_ZONE_MAX_M = 30

/**
 * Marge ajoutée au rayon d'un lieu : la précision annoncée par le GPS, au plus 30 m et la moitié du rayon.
 * Un visiteur au bord de la zone n'en est plus exclu par une erreur de quelques mètres du GPS.
 */
export function margeZoneM(rayonM: number, precisionM?: number | null): number {
  return Math.max(0, Math.min(precisionM ?? 0, MARGE_ZONE_MAX_M, rayonM / 2))
}

/**
 * Le visiteur est dans la zone du spectacle : à moins du rayon du lieu (marge GPS comprise). C'est la
 * seule condition pour faire apparaître l'animation : aucune distance précise au point du spectacle.
 */
export function dansZone(position: Coordonnees | null | undefined, lieu: Coordonnees & { rayonM: number }, precisionM?: number | null): boolean {
  return !!position && distanceM(position, lieu) <= lieu.rayonM + margeZoneM(lieu.rayonM, precisionM)
}

/**
 * Distance (m) au-delà du rayon du lieu dans laquelle le visiteur peut déclarer « Je suis déjà sur place ».
 * Au pied des bâtiments, le GPS d'un téléphone se trompe souvent de 30 à 80 m (signal renvoyé par les
 * façades, première position tirée du Wi-Fi), même quand il annonce une bonne précision.
 */
export const TOLERANCE_SUR_PLACE_M = 100

/**
 * Le visiteur est près du lieu sans être dans sa zone : il peut déclarer être sur place. Le spectacle
 * apparaissant de toute façon devant lui, le GPS ne sert plus qu'à vérifier qu'il est dans le quartier.
 */
export function aProximite(position: Coordonnees | null | undefined, lieu: Coordonnees & { rayonM: number }): boolean {
  return !!position && distanceM(position, lieu) <= lieu.rayonM + TOLERANCE_SUR_PLACE_M
}

/** Cap de `a` vers `b` en degrés (0 = nord, 90 = est), sur le grand cercle. */
export function capVers(a: Coordonnees, b: Coordonnees): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const dLon = rad(b.longitude - a.longitude)
  const y = Math.sin(dLon) * Math.cos(rad(b.latitude))
  const x = Math.cos(rad(a.latitude)) * Math.sin(rad(b.latitude)) - Math.sin(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.cos(dLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export function formaterDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`
}

/** Temps de marche à 4,5 km/h, arrondi à la minute. */
export function minutesAPied(m: number): number {
  return Math.max(1, Math.round(m / 75))
}

// Emprise de la carte stylisée du centre de Montbéliard (environ 2 km × 3 km).
export const EMPRISE = {
  ouest: 6.7897,
  est: 6.8163,
  nord: 47.523,
  sud: 47.496,
  largeur: 400,
  hauteur: 600,
}

export function projeter(c: Coordonnees): { x: number; y: number } {
  const x = ((c.longitude - EMPRISE.ouest) / (EMPRISE.est - EMPRISE.ouest)) * EMPRISE.largeur
  const y = ((EMPRISE.nord - c.latitude) / (EMPRISE.nord - EMPRISE.sud)) * EMPRISE.hauteur
  return { x, y }
}

export function deprojeter(x: number, y: number): Coordonnees {
  return {
    longitude: EMPRISE.ouest + (x / EMPRISE.largeur) * (EMPRISE.est - EMPRISE.ouest),
    latitude: EMPRISE.nord - (y / EMPRISE.hauteur) * (EMPRISE.nord - EMPRISE.sud),
  }
}

/** Mètres par unité de carte, pour dessiner un rayon de proximité à l'échelle. */
export const METRES_PAR_UNITE = distanceM(
  { latitude: EMPRISE.nord, longitude: EMPRISE.ouest },
  { latitude: EMPRISE.nord, longitude: EMPRISE.est },
) / EMPRISE.largeur
