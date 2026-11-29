# Audit des technologies et test sur smartphone — 29 novembre 2026

Complète `audit-gps-ra.md`. Tests faits sur un vrai téléphone branché au PC (débogage USB, outils de
développement de Chrome à distance), sur le serveur de développement (`npm run dev:mobile`).

**Téléphone testé** : OPPO CPH2797, Android 17, Chrome 156, GPU Mali-G1-Ultra, écran 360×695 (×3).
WebXR « immersive-ar » disponible (ARCore), WebGL 2, position et caméra autorisées, boussole absolue.

## 1. Problèmes constatés sur le téléphone, et corrigés

| # | Constat sur l'appareil | Cause | Correction |
| --- | --- | --- | --- |
| 1 | **Le spectacle ne s'affichait pas du tout** en WebXR : ni le modèle ni le repère rose du diagnostic, alors que la scène était dessinée (7 appels de rendu, 4 082 triangles, aucune erreur). | Three.js r183 utilise l'API **WebXR Layers** (couche de projection) dès que `XRWebGLBinding.createProjectionLayer` existe. Chrome 156 l'expose sur Android, mais cette couche ne s'affiche pas sur l'image de la caméra. Vérifié : en forçant la couche classique `XRWebGLLayer`, le modèle apparaît. | `SceneWebXR.tsx` : `sansCouchesDeProjection()` masque cette API le temps de l'ouverture de la session, puis la rétablit. |
| 2 | Avertissement « WebGL: too many errors » : 512 erreurs `INVALID_FRAMEBUFFER_OPERATION` (« clear… outside of an XRSession animation frame callback »). | La boucle de rendu était posée après l'ouverture de la session : three.js relançait aussi sa boucle de fenêtre, et la scène était rendue une seconde fois par image, hors de l'image XR. | `SceneWebXR.tsx` : la boucle ignore les appels sans image XR. Après correction : `gl.getError()` = 0. |
| 3 | **6,4 Mo** de moteur 8th Wall (`xr.js` 1 012 Ko + `xr-slam.js` 5 408 Ko) téléchargés pendant les consignes, alors que ce téléphone utilise WebXR (le modèle 3D, lui, fait 44 Ko). | `prechargerRA` chargeait toujours le moteur sur smartphone. | `PageRA.tsx`, `moteur.ts` : moteur préchargé seulement si WebXR n'est pas disponible (il reste chargé à la demande en cas d'échec de WebXR). Après correction : aucun fichier `/xr8/` téléchargé. |
| 4 | À l'intérieur, GPS à **±49 m** à l'ouverture puis ±5 m une trentaine de secondes plus tard. Le modèle posé tout de suite s'est ensuite déplacé de ~15 m. | La première pose acceptait n'importe quelle précision. | `ancrageGps.ts` : première pose seulement si l'incertitude est ≤ 25 m (attente de 8 s au plus, puis pose devant le visiteur). État « attente d'un GPS à ±25 m » dans `?diag`. |
| 5 | Avertissement three.js « PCFSoftShadowMap has been deprecated ». | Ombres réglées en `PCFSoftShadowMap`, abandonné depuis r183. | `contenu3d.ts` : `PCFShadowMap` (ce que three.js utilisait déjà). |

**Résultat final sur le téléphone** (capture faite par `adb`) : moteur WebXR (ARCore), GPS ±4,5 m,
spectacle « posé à ses coordonnées » à 16 m (cap 110°), visible avec son ombre au sol, boussole retenue
(24/24 mesures), aucune erreur WebGL, aucune erreur JavaScript.

Parcours vérifiés sans erreur : carte (`/?lieu=3`), fiche du lieu, agenda, affiches, scanner, réalité
augmentée du spectacle (consignes → session WebXR → apparition → fin du spectacle → « Le voir devant moi »).

Restant, sans effet visible : avertissement MapLibre « Expected value to be of type number, but found
null » sur la carte. Il vient du style tiers OpenFreeMap « positron », pas des couches de l'application.

## 2. Technologies du projet : rôle et verdict

| Technologie | Rôle | Verdict |
| --- | --- | --- |
| **WebXR + ARCore** (Chrome Android) | RA du spectacle sur Android : calibrage exact de l'objectif, suivi en mètres réels, image plein écran, interface superposée (`dom-overlay`). | **À garder, moteur principal sur Android.** Testé : fonctionne. Gratuit, natif du navigateur, rien à télécharger. Seul moteur qui donne des distances en vrais mètres, indispensable pour poser un modèle à des coordonnées. |
| **8th Wall** (`@8thwall/engine-binary` 1.0.0) | Reconnaissance des affiches (cibles d'image) ; RA du spectacle sur iPhone et sur les Android sans ARCore. | **À garder pour ces deux usages**, et seulement eux. iPhone : Safari n'a pas de WebXR AR, 8th Wall est la seule voie web. Licence d'usage limitée (binaire fermé ; un moteur libre MIT existe dans un autre dépôt). Pas de VPS dans ce binaire. Pour le spectacle, l'échelle « responsive » n'est pas en mètres (voir `audit-gps-ra.md`). |
| **Three.js** r183 | Rendu 3D commun aux deux moteurs, chargement des GLB (Draco, Meshopt), ombre au sol. | **À garder.** Attention aux mises à jour : r183 a introduit la voie WebXR Layers qui n'affiche rien sur ce téléphone (contournement en place). Tester sur appareil avant chaque montée de version. |
| **Geolocation API** (`watchPosition`, haute précision) + filtre de Kalman | Zone du spectacle, point bleu, ancrage géographique. | **À garder.** Précision mesurée : ±5 m dehors ou près d'une fenêtre, ±25 à 50 m à l'intérieur. |
| **DeviceOrientation** (`deviceorientationabsolute`, `webkitCompassHeading`) | Nord pour l'ancrage, guide « où aller ». | **À garder.** Testé : orientation absolue disponible et retenue pendant la session WebXR. |
| **MapLibre GL** + tuiles **OpenFreeMap** (données OpenStreetMap) | Carte des lieux, atelier spectacle. | **À garder** : libre, sans clé, ordre `[longitude, latitude]` respecté partout. |
| React 19, React Router 7, Vite, TanStack Query, i18next | Application. | Sans rapport avec la RA ; rien à changer. |
| `@google/model-viewer` | Déclaré dans `package.json`, mais seulement référencé par un fichier de types (`src/model-viewer.d.ts`) : aucune balise `<model-viewer>` ni import à l'exécution. | **Inutilisé côté application.** Peut être retiré (non fait ici). |
| Express, Prisma/MariaDB, Sharp, glTF-Transform, Meshoptimizer | API, base, optimisation des modèles. | Hors RA ; rien à changer. |

### Choix recommandé, par appareil

| Appareil | Moteur pour le spectacle | Moteur pour les affiches |
| --- | --- | --- |
| Android avec ARCore (cas testé) | **WebXR** (déjà le cas) | 8th Wall (cibles d'image) |
| iPhone (Safari) | 8th Wall | 8th Wall |
| Android sans ARCore | 8th Wall | 8th Wall |
| Ordinateur | Aperçu simulé | Aperçu simulé |

Aucune technologie payante ni nouvelle dépendance n'est nécessaire. Pour un placement plus précis que le
GPS (±5 m au mieux), la piste gratuite compatible reste une **cible d'image sur le lieu** (plaque,
panneau, fresque), reconnue par 8th Wall comme les affiches.

## 3. Accrocher le spectacle à un endroit réel : toutes les technologies

**Constat sur le téléphone (29/11, à l'intérieur)** : GPS entre ±44 m et ±26 m pendant 8 s. Faute de
position à ±25 m, le repli pose le spectacle devant le visiteur (« placement : devant le visiteur »).
Dehors, le même téléphone donnait ±4,5 m, et le spectacle était posé à ses coordonnées.

Fonctions mesurées sur le téléphone (Chrome 156) : détection des surfaces (hit-test) **oui**, ancres
**oui**, ancres persistantes **non**, profondeur (occlusion) **oui**, suivi d'image WebXR **non**.

| Technologie | Précision | iPhone | Android | Gratuit | Images envoyées à un serveur | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| GPS + boussole (en place) | 5 à 15 m dehors, inutilisable à l'intérieur | oui | oui | oui | non | Garder pour l'extérieur. |
| **Repère visuel du lieu** (cible d'image 8th Wall : plaque, panneau, fresque, façade plane) | centimétrique à la reconnaissance, puis tenu par le SLAM | oui | oui (via 8th Wall) | oui (binaire + générateur de cibles libres) | non, tout dans le téléphone | **Recommandé.** Le serveur génère déjà ces cibles pour les affiches (`cibleImage.ts`). |
| Toucher une surface pour poser (hit-test WebXR / 8th Wall) | sur la surface touchée, à l'endroit choisi par le visiteur | oui | oui | oui | non | Bon repli à la place de « devant moi ». Le lieu exact dépend du visiteur. |
| Ancres WebXR | stabilise un point pendant la séance | non | oui | oui | non | Complément (moins de dérive), pas une position géographique. |
| Ancres persistantes | retrouve un point d'une visite à l'autre | non | **non** sur ce téléphone (Quest seulement) | — | — | Non disponible. |
| Suivi d'image WebXR | — | non | derrière un drapeau de Chrome, non poursuivi par Chromium | — | — | Non utilisable. |
| ARCore Geospatial (VPS Google) | ~1 m, orientation ~2° | — | applications natives seulement | — | oui | Non disponible sur le web. |
| VPS Niantic (Lightship) | ~1 m | — | — | — | oui | Retiré : 8th Wall hébergé fermé fin février 2026, ni le binaire ni la version libre n'incluent le VPS. |
| Immersal VPS for Web | ~cm, après numérisation du lieu | oui | oui | non (offre gratuite limitée aux développeurs) | oui | Possible, mais payant et contraire à BNF-09. |
| MultiSet VPS (`@multisetai/vps`, Three.js) | ~cm, après numérisation | WebXR seulement | oui | non | oui | Possible sur Android, payant, contraire à BNF-09. |
| Profondeur WebXR (`depth-sensing`) | — | non | oui | oui | non | Pour l'occlusion (le modèle caché par les objets réels), pas pour l'ancrage. |

Sources : [Chromium 521896377](https://issues.chromium.org/issues/521896377),
[Needle — suivi d'image](https://engine.needle.tools/docs/how-to-guides/xr/image-tracking.html),
[8thwall.org — passage en open source](https://8thwall.org/blog/8th-wall-open-source),
[Road to VR](https://roadtovr.com/niantic-webar-platform-8th-wall-open-source/),
[ARCore Geospatial](https://developers.google.com/ar/develop/geospatial?authuser=26&hl=en),
[Immersal VPS for Web](https://github.com/immersal/vps-for-web/),
[MultiSet WebXR SDK](https://docs.multiset.ai/multiset/web-sdk/webxr-sdk).

### Décision du 29/11 : navigateur uniquement

Le repère visuel du lieu a été essayé puis **abandonné**. Une application native (React Native + ViroReact,
ARCore : Cloud Anchors et ancres géospatiales) a ensuite été essayée, puis **abandonnée** : le projet reste
une application web. Sur Android, la réalité augmentée passe par **WebXR, qui fonctionne avec ARCore** dans
Chrome (suivi du décor, calibrage de la caméra) ; le spectacle est posé par le GPS et la boussole. Le code de
l'application native et ce qui la servait côté API (colonnes `lieu.ancre_cloud_*`, routes `ancre-cloud`,
champs `ancreCloud` et `clipNom`) ont été retirés.

## 4. Outils de test installés

- Outils Android de Google (`adb`) dans `%LOCALAPPDATA%\Android\platform-tools`.
- Mode `?diag` : en plus du panneau, la scène WebXR expose `window.__raXr` (moteur de rendu, session,
  état) pour l'inspection à distance avec les outils de développement de Chrome (`chrome://inspect`).
