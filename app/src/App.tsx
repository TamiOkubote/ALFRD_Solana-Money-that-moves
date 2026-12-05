import { useCallback, useMemo, useState } from 'react'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider, WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import '@solana/wallet-adapter-react-ui/styles.css'
import { ActivityLog } from './components/ActivityLog'
import { CreateEventPanel } from './components/CreateEventPanel'
import { EventPanel } from './components/EventPanel'
import { SimulationView } from './components/SimulationView'
import { UsdcPanel } from './components/UsdcPanel'
import type { ActivityEntry, RunAction } from './lib/activity'
import { RPC_URL, explorerUrl, shortKey } from './lib/config'
import { HOOK_PROGRAM_ID, PROGRAM_ID } from './lib/program'
import { BANNER } from './lib/ascii'

const DEVNET_USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'

function Dashboard() {
  const [usdcMint, setUsdcMintState] = useState(() => localStorage.getItem('usdcMint') ?? DEVNET_USDC)
  const [selectedEvent, setSelectedEvent] = useState('')
  const [entries, setEntries] = useState<ActivityEntry[]>([])
  const [refreshKey, setRefreshKey] = useState(0)
  const [mode, setModeState] = useState<'live' | 'sim'>(() => (location.hash === '#sim' ? 'sim' : 'live'))

  const setMode = (m: 'live' | 'sim') => {
    history.replaceState(null, '', m === 'sim' ? '#sim' : location.pathname)
    setModeState(m)
  }

  const setUsdcMint = (mint: string) => {
    localStorage.setItem('usdcMint', mint)
    setUsdcMintState(mint)
  }

  const run: RunAction = useCallback(async (label, action, sigOf) => {
    const id = Date.now() + Math.random()
    try {
      const result = await action()
      const sig = sigOf ? sigOf(result) : typeof result === 'string' ? result : undefined
      setEntries((prev) => [{ id, ok: true, label, detail: 'Confirmed', sig }, ...prev])
      return result
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      setEntries((prev) => [{ id, ok: false, label, detail }, ...prev])
      return undefined
    } finally {
      setRefreshKey((k) => k + 1)
    }
  }, [])

  return (
    <div className="layout">
      <header>
        <div className="brand">
          <pre className="banner" aria-label="Anti-Scalp Tickets">{BANNER}</pre>
          <p className="tagline">
            &gt; TICKETS FOR GRASSROOTS GIGS. NO SCALPERS. RESALE CAPPED AT 110%. ARTISTS GET HALF THE MARKUP.
            <span className="cursor">█</span>
          </p>
          <p className="muted small">
            ESCROW{' '}
            <a href={explorerUrl('address', PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
              {shortKey(PROGRAM_ID)}
            </a>{' '}
            · HOOK{' '}
            <a href={explorerUrl('address', HOOK_PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
              {shortKey(HOOK_PROGRAM_ID)}
            </a>{' '}
            · RPC {RPC_URL}
          </p>
        </div>
        <div className="header-actions">
          <nav className="tabs" aria-label="Mode">
            <button className={mode === 'live' ? 'active' : ''} onClick={() => setMode('live')}>
              Live
            </button>
            <button className={mode === 'sim' ? 'active' : ''} onClick={() => setMode('sim')}>
              Simulation
            </button>
          </nav>
          {mode === 'live' && <WalletMultiButton />}
        </div>
      </header>
      <div hidden={mode !== 'sim'}>
        <SimulationView />
      </div>
      <div hidden={mode !== 'live'}>
      <main>
        <div className="column">
          <UsdcPanel usdcMint={usdcMint} setUsdcMint={setUsdcMint} run={run} refreshKey={refreshKey} />
          <CreateEventPanel usdcMint={usdcMint} run={run} onCreated={(e) => setSelectedEvent(e.toBase58())} />
          <ActivityLog entries={entries} />
        </div>
        <div className="column wide">
          <EventPanel selected={selectedEvent} setSelected={setSelectedEvent} run={run} refreshKey={refreshKey} />
        </div>
      </main>
      </div>
    </div>
  )
}

export default function App() {
  const wallets = useMemo(() => [], [])
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: 'confirmed' }}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <Dashboard />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  )
}
