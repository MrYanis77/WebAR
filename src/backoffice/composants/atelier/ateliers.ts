// Les deux ateliers 3D du back-office. Un modèle 3D appartient à un seul atelier (son « usage ») :
//  · atelier affiche : l'animation qui sort d'une affiche (modèles affiche) ;
//  · atelier spectacle : l'animation placée sur le lieu d'un spectacle (modèles spectacle, mairie).
import type { NomIcone } from '../../../commun/Icone'

export type Usage = 'AFFICHE' | 'LIEU'

export const LIBELLES_ATELIER: Record<Usage, { atelier: string; modele: string; icone: NomIcone }> = {
  AFFICHE: { atelier: 'Atelier affiche', modele: 'Modèle affiche', icone: 'affiche' },
  LIEU: { atelier: 'Atelier spectacle', modele: 'Modèle spectacle', icone: 'pin' },
}
