// Filet de sécurité à la racine : une erreur d'affichage imprévue (donnée manquante, navigateur ancien)
// montre un message et un bouton pour recharger, au lieu d'une page blanche.
import { Component, type ErrorInfo, type ReactNode } from 'react'

export class FiletErreur extends Component<{ children: ReactNode }, { erreur: boolean }> {
  state = { erreur: false }

  static getDerivedStateFromError() {
    return { erreur: true }
  }

  componentDidCatch(erreur: Error, info: ErrorInfo) {
    console.error('Erreur d’affichage', erreur, info.componentStack)
  }

  render() {
    if (!this.state.erreur) return this.props.children
    return (
      <main role="alert" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
        <div style={{ maxWidth: 360, display: 'grid', gap: 14 }}>
          <h1 style={{ margin: 0, fontSize: 24 }}>Un problème est survenu</h1>
          <p style={{ margin: 0 }}>La page n’a pas pu s’afficher. Réessayez dans un instant.</p>
          <button type="button" className="btn btn-primaire" onClick={() => location.reload()}>
            Recharger la page
          </button>
          <a href="/">Revenir à l’accueil</a>
        </div>
      </main>
    )
  }
}
