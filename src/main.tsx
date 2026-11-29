import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import App from './App'
import { FiletErreur } from './commun/FiletErreur'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FiletErreur>
      <App />
    </FiletErreur>
  </StrictMode>,
)
