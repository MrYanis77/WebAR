// Logo Mira (dossier public/logos). Chaque variante a le fond d'une couleur de la charte : on choisit celle
// qui se fond dans la page (« clair » sur le fond craie, « sombre » sur l'encre) ; la variante « couleur »
// (bordeaux et coins cyan) sert de marque forte : favicon, menu, page de connexion sur photo.

/** clair : fond craie, lettres encre · sombre : fond encre, lettres craie · couleur : fond bordeaux, coins cyan. */
export type VarianteLogo = 'clair' | 'sombre' | 'couleur'
export type FormeLogo = 'carre' | 'rectangle'

const FICHIERS: Record<VarianteLogo, string> = {
  clair: 'blanc-noir',
  sombre: 'noir-blanc',
  couleur: 'couleur',
}

/** Rapport largeur / hauteur des fichiers SVG (160 × 160 et 280 × 160). */
const RAPPORT: Record<FormeLogo, number> = { carre: 1, rectangle: 280 / 160 }

export function Logo({
  forme = 'rectangle',
  variante = 'clair',
  hauteur = 32,
  className,
  decoratif = false,
}: {
  forme?: FormeLogo
  variante?: VarianteLogo
  /** Hauteur affichée, en pixels (la largeur suit les proportions du fichier). */
  hauteur?: number
  className?: string
  /** Logo à côté du nom écrit en toutes lettres : ignoré par les lecteurs d'écran. */
  decoratif?: boolean
}) {
  return (
    <img
      src={`/logos/logo_${forme}_${FICHIERS[variante]}.svg`}
      alt={decoratif ? '' : 'Mira'}
      width={Math.round(hauteur * RAPPORT[forme])}
      height={hauteur}
      className={`logo-mira ${className ?? ''}`}
      draggable={false}
    />
  )
}
