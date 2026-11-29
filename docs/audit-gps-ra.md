# Audit GPS, carte et réalité augmentée — 29 novembre 2026

Audit du code existant (branche `main`, modifications non commitées comprises), fait avant toute correction.
« Confirmé » = vérifié dans le code (ligne citée) ; « hypothèse » = plausible, à vérifier sur le terrain.

## 1. Fichiers lus

| Rôle | Fichier |
| --- | --- |
| Position du visiteur (navigator.geolocation, filtre) | `src/visiteur/contexte/position.tsx`, `src/visiteur/contexte/filtrePosition.ts` |
| Calculs géographiques (distance, zone, cap) | `src/commun/geo.ts` |
| Carte OpenStreetMap (MapLibre, tuiles OpenFreeMap) | `src/visiteur/composants/CarteLieux.tsx` |
| Placement du modèle dans l'atelier spectacle | `src/backoffice/composants/atelier/AtelierMonument.tsx`, `VueMonument.tsx` |
| Vue de réalité augmentée (choix du moteur, zone, déclenchement) | `src/visiteur/composants/VueRA.tsx`, `src/visiteur/pages/PageRA.tsx` |
| Moteur 8th Wall + Three.js | `src/visiteur/composants/SceneRA.tsx`, `src/visiteur/ra/moteur.ts` |
| WebXR (ARCore) + Three.js | `src/visiteur/composants/SceneWebXR.tsx`, `src/visiteur/ra/sessionXr.ts` |
| Poses, cadrage, modèle | `src/visiteur/ra/contenu3d.ts` |
| Boussole, déclinaison | `src/visiteur/ra/boussole.ts`, `src/visiteur/hooks/cap.ts` |
| Ancrage GPS → repère SLAM | `src/visiteur/ra/ancrageGps.ts` |
| Repli sans moteur (rotation seule) | `src/visiteur/composants/ModeleSimule.tsx` |

Données du lieu testé (base locale) : lieu « Logment Crous » 47.510898, 6.795887, rayon 45 m ;
animation « Animation Crous » posée à 47.510875, 6.795817 (≈ 6 m au sud-ouest du point du lieu),
socle à 8 m du sol, taille 2,8 m.

## 2. Cause principale (confirmée)

**Les coordonnées de l'animation ne sont utilisées par aucun moteur de réalité augmentée.**

- `SceneRA.tsx` (8th Wall) et `SceneWebXR.tsx` (WebXR) n'exposent que `poserDevant()` et
  `poserDansZone()`. Les deux posent le modèle **droit devant la caméra**, au moment où il apparaît
  (`poseCadree`, `contenu3d.ts:444`). `animation.placement.latitude / longitude` n'est lu nulle part
  côté visiteur ; seuls `tailleM` et `hauteurM` le sont (`VueRA.tsx:252-253`).
- Le module `ra/ancrageGps.ts` (conversion GPS + boussole → repère SLAM, stabilisation) est complet,
  mais **aucun fichier ne l'importe** : il a été débranché dans les modifications non commitées
  (la version commitée `HEAD` de `SceneRA.tsx` appelait encore `poserGps(placement)`).
- L'atelier (`AtelierMonument.tsx:164-168`) et le type `PlacementGps` (`types.ts:165`) affirment
  pourtant que « le téléphone pose le modèle à cette position ». D'où le malentendu : le point
  marron est enregistré, mais ignoré sur le téléphone.

L'apparition elle-même dépend du GPS : le spectacle n'apparaît que si la position du visiteur est à
moins du rayon (+ marge) du **point du lieu** (`geo.ts`, `dansZone`). Avec un GPS décalé de plusieurs
dizaines de mètres (point bleu), le visiteur est déclaré hors zone et ne voit rien.

## 3. Points demandés, un par un

| # | Point | Verdict | Détail |
| --- | --- | --- | --- |
| 1 | Récupération de la position | Correct | `getCurrentPosition` (réseau, rapide) puis `watchPosition` (`position.tsx:104-105`). |
| 2 | Précision horizontale / verticale | **Erreur confirmée** | Voir § 4.1 : la précision affichée est 2 à 3 fois trop optimiste. L'altitude GPS n'est pas utilisée (bon choix : ±10 à 20 m) ; la hauteur vient de l'atelier. |
| 3 | Ancienneté des mesures | Correct, à surveiller | `maximumAge: 0` pour le suivi ; mesures plus anciennes que l'estimation écartées (`filtrePosition.ts:32`). La première position peut dater de 30 s (`maximumAge: 30_000`), puis elle est remplacée. Une position figée (intérieur, plus de mesure) n'est pas signalée comme vieillissante : hypothèse de gêne mineure. |
| 4 | Configuration `navigator.geolocation` | Correct | `enableHighAccuracy: true`, `timeout: 30 s`. |
| 5 | Permissions | Correct | Refus, indisponibilité, changement d'autorisation suivis (`position.tsx:121-145`) ; « position approximative » d'Android détectée. |
| 6 | Conversion latitude / longitude | Correct | Haversine pour les distances ; approximation plane est/nord pour la RA (`ancrageGps.ts:60`), exacte à mieux que 0,1 % sur quelques km. |
| 7 | Ordre des coordonnées | Correct | `[longitude, latitude]` partout pour MapLibre (`CarteLieux.tsx:171, 246`, `VueMonument.tsx:87, 110`) ; `{latitude, longitude}` partout ailleurs. |
| 8 | Projection de la carte | Correct | MapLibre (Web Mercator) ; marqueurs placés par coordonnées, aucune conversion maison. Seul `projeter()` de `geo.ts` (carte stylisée) n'est plus utilisé par la carte. |
| 9 | Géographique → Three.js | **Non branché** (§ 2) | Les formules d'`ancrageGps.ts` sont justes (vérifiées : est = +X, nord = −Z pour un nord SLAM à 0°, repère direct). |
| 10 | Origine du repère | Correct, avec hypothèse | 8th Wall : caméra posée à (0 ; 1,6 ; 0), sol à y = 0. WebXR `local` : origine = téléphone à l'ouverture, sol supposé à y = −1,6. Hypothèse : le téléphone n'est pas toujours à 1,6 m (erreur ±0,3 m sur la hauteur du sol). |
| 11 | Unités et axes | **Limite confirmée (8th Wall)** | Three.js : Y vers le haut, −Z devant. WebXR : mètres réels. 8th Wall est configuré en `scale: 'responsive'` (`SceneRA.tsx:468`) : l'unité vaut « hauteur réelle du téléphone / 1,6 », pas un mètre. Sans effet pour un modèle posé devant, mais une erreur proportionnelle à la distance pour un modèle posé par GPS (téléphone tenu à 1,35 m → −16 %, soit 6 m à 40 m). |
| 12 | Synchronisation GPS ↔ caméra | Correct dans `ancrageGps.ts`, non branché | Chaque mesure GPS est associée à la pose de la caméra **à sa réception** (`HistoriqueCamera`), et la boussole seulement caméra immobile. |
| 13 | Repère Three.js vs repère de suivi | Correct | Les deux moteurs pilotent directement la caméra Three.js : le repère de la scène est celui du suivi. Le nord n'y est pas connu : il faut la boussole. |

### 4.1 Précision trop optimiste (confirmée)

`position.tsx:84` publie `precisionM = √variance` du filtre de Kalman. Ce filtre suppose des erreurs
GPS indépendantes d'une seconde à l'autre ; en ville, elles persistent une dizaine de secondes
(multitrajets sur les façades). Calcul en régime établi (une mesure par seconde, vitesse de 3 m/s) :

| Précision annoncée par le téléphone | Précision publiée par l'application |
| --- | --- |
| ±10 m | ±5,1 m |
| ±15 m | ±6,4 m |
| ±20 m | ±7,5 m |

Conséquences : le halo de précision de la carte (affiché au-delà de 8 m, `CarteLieux.tsx:253`) reste
caché jusqu'à ±21 m annoncés, ce qui donne au point bleu une fausse assurance ; la marge de zone
(`margeZoneM`) est réduite d'autant.

## 5. Synchronisation avec la réalité augmentée : ce qui est possible

Pour poser un modèle à une latitude / longitude, il faut deux mesures, faites par le téléphone :

1. **Où est le téléphone sur Terre** : GPS, ±5 à 30 m en ville (parfois plus au pied des bâtiments).
2. **Où est le nord dans le repère du suivi** : boussole, ±5 à 20° (perturbée par les voitures, grilles, armatures).

`ancrageGps.ts` fait cette fusion correctement (moyenne des positions avec le SLAM comme modèle de
mouvement, mesures aberrantes écartées, nord robuste, déclinaison magnétique corrigée), puis
`StabilisationGps` fige le modèle dans le décor. **Aucun filtrage ne rend ce placement précis au mètre** :
l'erreur attendue est celle du GPS (souvent 5 à 15 m, davantage au pied d'un bâtiment) plus
distance × erreur du nord (10° à 30 m ≈ 5 m). Une fois posé, le modèle est tenu par le SLAM : il ne
suit pas la caméra, on peut tourner autour, il ne saute pas à chaque mesure GPS (il ne se recale que si
l'estimation s'écarte nettement).

### Ancres, VPS, reconnaissance visuelle

| Technique | Disponible ? | Remarque |
| --- | --- | --- |
| VPS Niantic (Lightship) | **Non** | Le binaire `@8thwall/engine-binary` utilisé n'inclut pas le VPS (README du paquet). Service propriétaire en ligne. |
| ARCore Geospatial API (VPS Google) | **Non sur le web** | Réservée aux SDK natifs (Android, iOS, Unity) ; WebXR ne l'expose pas. |
| VPS libre (photogrammétrie + serveur de localisation) | Possible mais lourd | Aucun VPS web prêt à l'emploi ; il faudrait envoyer des images à un serveur, contraire à BNF-09 (rien n'est envoyé). |
| **Cible d'image sur le lieu** (plaque, panneau, fresque, façade plane) | **Oui, gratuit** | Les cibles d'image sont incluses dans le binaire 8th Wall (déjà utilisées pour les affiches). Précision centimétrique au moment de la reconnaissance, puis tenue par le SLAM. C'est la seule voie précise compatible avec l'architecture. Non implémenté ici (demande un visuel de référence par lieu). |
| Ancres WebXR (`anchors`) | Android Chrome seulement | Stabilisent un point pendant la session ; n'apportent pas de position géographique. |
| Détection du sol (WebXR `hit-test`) | Android Chrome seulement | Corrigerait la hauteur du sol supposée (1,6 m). Non implémenté. |

### Intégration dans le décor

- **Stabilisation et ancrage pendant la séance** : oui (SLAM des deux moteurs + `StabilisationGps`).
- **Dérive** : le SLAM dérive de l'ordre de 1 % de la distance parcourue ; l'ancrage GPS la compense
  lentement (recalage au-delà de la moitié de l'incertitude). Réinitialisation du suivi détectée
  (saut de la caméra) : l'ancrage repart de zéro et repose le modèle à sa place géographique.
- **Altitude** : hauteur du socle réglée dans l'atelier, au-dessus du sol supposé ; l'altitude GPS n'est pas fiable.
- **Orientation** : cap fixé dans l'atelier, ou « face au visiteur » figé au moment de la pose.
- **Occlusion par les objets réels** : **non disponible** avec 8th Wall (pas de profondeur dans le binaire).
  En WebXR, la fonction `depth-sensing` existe sur les Android compatibles ARCore Depth, mais
  elle n'est pas branchée ici. Seule l'ombre portée sur le sol est dessinée.
- **iPhone** : pas de WebXR « immersive-ar » dans Safari ; 8th Wall reste le moteur.

## 6. Corrections retenues

1. `position.tsx` : la précision publiée n'est jamais meilleure que celle annoncée par le téléphone
   pour sa dernière mesure (halo et marge de zone honnêtes).
2. `ancrageGps.ts` : regroupement des étapes de l'ancrage dans une classe `SuiviGps` (mesures GPS,
   boussole, historique de la caméra, stabilisation, orientation figée).
3. `SceneRA.tsx` et `SceneWebXR.tsx` : nouvelle commande `poserGps(placement)` qui pose le modèle à ses
   coordonnées ; `poserDevant` et `poserDansZone` sont conservées.
4. `VueRA.tsx` : dans la zone (selon le GPS), le spectacle est posé à ses coordonnées ; s'il est hors
   de l'image, un bouton « Le voir devant moi » le repose devant le visiteur. « Je suis déjà sur place »
   (GPS jugé faux par le visiteur) garde la pose devant lui. Relancer garde la place du modèle.
5. Panneau `?diag` : latitude, longitude, précision, âge, coordonnées de l'animation, distance,
   coordonnées Three.js du modèle, état du suivi, état de l'ancrage (positions, nord, incertitude).

Non corrigé, à décider : passage de 8th Wall en `scale: 'absolute'` (unités en mètres, mais calibrage
au démarrage ; un essai précédent laissait le suivi « limité »), détection du sol, occlusion, cibles
d'image sur les lieux.

## 7. Corrections effectuées

| Fichier | Modification |
| --- | --- |
| `src/visiteur/contexte/position.tsx` | `precisionM = max(√variance, précision de la dernière mesure)`. Coordonnées et filtre inchangés. |
| `src/visiteur/ra/ancrageGps.ts` | Ajout de la classe `SuiviGps` (en fin de fichier) : alimente `AncrageGps` (GPS + boussole associés à la pose de la caméra), pose le modèle, le stabilise (`StabilisationGps`), fige l'orientation « face au visiteur » à la première pose, repart de zéro si le suivi saute. Classes existantes inchangées. |
| `src/visiteur/composants/SceneRA.tsx` | Prop `gps`, commande `poserGps(placement)`, boussole suivie dès l'ouverture (spectacle), mise à jour de l'ancrage à chaque image, repli devant le visiteur si aucune boussole après 3 s (événement `pose-devant`), diagnostic (coordonnées Three.js du modèle, état de l'ancrage). |
| `src/visiteur/composants/SceneWebXR.tsx` | Mêmes ajouts (repère `local` de la session, en mètres). |
| `src/visiteur/composants/VueRA.tsx` | Placement de l'atelier (ou point du lieu par défaut) passé aux scènes ; pose géographique quand le GPS place le visiteur dans la zone, devant lui sinon (« Je suis déjà sur place ») ; puce « Spectacle hors de l'image · Le voir devant moi » quand le modèle posé par GPS sort du champ ; « Relancer » garde la place d'un modèle posé par GPS ; lignes de diagnostic `animation` et `placement`. |
| `src/visiteur/ra/sessionXr.ts` | Commentaire d'en-tête mis à jour. |
| `src/commun/i18n/{fr,en,de}.ts` | Textes `ra.horsImage`, `ra.voirDevant`. |

## 8. Vérifications

- `tsc -b` : aucune erreur. Build Vite (dans un dossier temporaire, `dist/` non touché) : réussi.
- Simulation numérique de `SuiviGps` (script hors projet, conventions recalculées indépendamment) :

| Cas | Résultat |
| --- | --- |
| Sans bruit, nord SLAM à 37°, modèle à 20 m | Erreur 0,00 m, hauteur 2,00 m, face avant à 180,0° comme demandé : conversions et axes exacts. |
| GPS ±5 m, boussole ±5°, visiteur qui fait le tour du modèle | Erreur 1,8 m ; recalages seulement pendant les 4 premières secondes, puis le modèle ne bouge plus. |
| GPS biaisé de 25 m (façades) | Erreur 26 m : **un biais du GPS se retrouve tel quel dans la pose**, et l'incertitude affichée (±4,7 m) ne le voit pas. Limite physique, aucun filtre ne la corrige. |
| Réinitialisation du suivi (saut de 10 m) | Modèle reposé à sa place géographique (x 10,00 ; z −15,00). |
| « Face au visiteur », tour complet | Un seul cap pendant tout le tour : le modèle ne pivote pas avec le visiteur. |

- Non vérifié ici : le comportement réel sur téléphone (le navigateur intégré refuse le certificat
  auto-signé du serveur de développement). Hypothèse à contrôler sur place : la boussole envoie bien
  ses mesures pendant une session WebXR (ligne `ancrage` : « nord ±…° (n/n) » avec n > 0).

## 9. Protocole de test sur le terrain

1. Ouvrir `/lieux/<id>/ra?diag` au point jaune, téléphone à hauteur de poitrine.
2. Lire `gps brut` / `gps lissé` (précision, âge) et `animation` (distance et cap vers le point marron).
3. Après l'apparition : `placement` doit indiquer « à ses coordonnées », `ancrage` « posé à ses
   coordonnées » avec des positions et des caps retenus ; `pose gps` donne l'incertitude.
4. Marcher autour : `modèle (x, y, z)` ne doit pas changer (sauf recalage net, signalé par un saut).
5. Si le modèle est décalé d'environ l'écart entre le point bleu et le point jaune : c'est le GPS.
   La seule correction précise possible est une cible d'image sur le lieu (§ 5).
