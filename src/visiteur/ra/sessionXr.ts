// Réalité augmentée WebXR (ARCore, Android) pour les spectacles posés à un point GPS.
//
// Pourquoi : pour caler la 3D sur l'image de la caméra, il faut connaître le champ de vue exact de
// l'objectif. Aucune API web ne le donne, sauf WebXR : c'est le système (ARCore) qui fournit le calibrage
// de chaque caméra, le suivi de l'environnement et l'image en plein écran. Le moteur 8th Wall, lui, le
// déduit d'une base de modèles de téléphones : un Android non reconnu reçoit un champ par défaut (60°),
// la 3D paraît alors grossie et glisse quand le téléphone tourne. WebXR est donc utilisé dès qu'il est
// disponible ; sinon (iPhone, Android sans ARCore), le moteur 8th Wall prend le relais.
//
// Module léger (sans Three.js) : la session doit être demandée pendant le geste du visiteur (bouton des
// consignes), avant le chargement de la scène. Le spectacle est posé à ses coordonnées géographiques
// grâce au GPS et à la boussole, suivis par la scène (SceneWebXR) ; la session elle-même ne les demande pas.

let support: Promise<boolean> | null = null

/** WebXR « immersive-ar » utilisable (ARCore installé, page sécurisée) : vérifié une seule fois. */
export function webxrDisponible(): Promise<boolean> {
  support ??= (async () => {
    const xr = navigator.xr
    if (!xr || !window.isSecureContext) return false
    try {
      return await xr.isSessionSupported('immersive-ar')
    } catch {
      return false
    }
  })()
  return support
}

/**
 * Ouvre la session de réalité augmentée. À appeler directement dans le clic du visiteur (le navigateur
 * l'exige). `racine` : élément affiché par-dessus la caméra (boutons, indications). Renvoie null si la
 * session est refusée ou si l'interface ne peut pas être superposée (le moteur 8th Wall prend le relais).
 */
export function ouvrirSessionXr(racine: Element | null): Promise<XRSession | null> {
  const xr = navigator.xr
  if (!xr) return Promise.resolve(null)
  const init: XRSessionInit = {
    requiredFeatures: ['local'],
    // camera-access : image de la caméra pour la photo ; dom-overlay : interface de l'application.
    optionalFeatures: ['dom-overlay', 'camera-access'],
  }
  if (racine) init.domOverlay = { root: racine }
  return xr
    .requestSession('immersive-ar', init)
    .then((session) => {
      if (session.domOverlayState) return session
      // Sans interface superposée, le visiteur ne verrait ni boutons ni indications.
      void session.end().catch(() => {})
      return null
    })
    .catch(() => null)
}
