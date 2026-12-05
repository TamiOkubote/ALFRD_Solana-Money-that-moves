import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// No <StrictMode>: its simulated unmount runs useStandardWalletAdapters' cleanup, which
// destroys the wallet adapters (unsubscribing their account `change` listeners) while React
// keeps using them, so the app never sees wallet account switches.
createRoot(document.getElementById('root')!).render(<App />)
