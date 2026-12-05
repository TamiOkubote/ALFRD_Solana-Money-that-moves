import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityLog } from './ActivityLog'
import { AsciiTicket } from './AsciiTicket'
import type { ActivityEntry } from '../lib/activity'
import { bar } from '../lib/ascii'
import { RESALE_CAP_PERCENT, formatUsdc, shortKey } from '../lib/config'
import {
  ARTIST_MARKUP_SHARE_PERCENT,
  apply,
  describe,
  initialState,
  mulberry32,
  nameOf,
  randomActions,
  resaleCap,
  scenario,
  type SimAction,
  type SimResult,
  type SimState,
} from '../lib/simulator'

const SEED = 0x5ca1b
const SPEEDS = [
  { label: '0.5s', ms: 500 },
  { label: '1s', ms: 1000 },
  { label: '2s', ms: 2000 },
]

function useSimulation() {
  const [init] = useState(() => {
    const seeded = mulberry32(SEED)
    return { rng: seeded, state: initialState(seeded) }
  })
  const rng = useRef(init.rng)
  const [state, setState] = useState<SimState>(init.state)
  const [prev, setPrev] = useState<SimState | null>(null)
  const [queue, setQueue] = useState<SimAction[]>(scenario)
  const [results, setResults] = useState<SimResult[]>([])
  const [log, setLog] = useState<ActivityEntry[]>([])
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1000)

  const step = useCallback(() => {
    if (queue.length === 0) return setPlaying(false)
    const { state: next, result } = apply(state, queue[0], rng.current)
    if (queue.length === 1) setPlaying(false)
    setPrev(state)
    setState(next)
    setQueue(queue.slice(1))
    setResults((r) => [result, ...r])
    setLog((l) => [{ id: Date.now() + Math.random(), ok: result.ok, label: result.label, detail: result.detail, sig: result.sig }, ...l])
  }, [queue, state])

  const running = playing && queue.length > 0
  useEffect(() => {
    if (!running) return
    const t = setTimeout(step, speed)
    return () => clearTimeout(t)
  }, [running, speed, step])

  const reset = () => {
    rng.current = mulberry32(SEED)
    setState(initialState(rng.current))
    setPrev(null)
    setQueue(scenario())
    setResults([])
    setLog([])
    setPlaying(false)
  }

  const addRandom = (n: number) => {
    const projRng = mulberry32(Date.now())
    const projected = queue.reduce((s, a) => apply(s, a, projRng).state, state)
    setQueue((q) => [...q, ...randomActions(projected, projRng, n)])
  }

  return { state, prev, queue, results, log, running, setPlaying, speed, setSpeed, step, reset, addRandom }
}

export function SimulationView() {
  const sim = useSimulation()
  const { state, prev, queue, results } = sim
  const total = results.length + queue.length
  const last = results[0]
  const ev = state.event

  return (
    <main>
      <div className="column">
        <section className="card sim">
          <h2>S1 · Simulation controls</h2>
          <p className="hint">Synthetic wallets and data · rules mirror the on-chain programs · nothing is sent to Solana</p>
          <p className="meter-line">
            <span className="meter">[{bar(results.length, total, 18)}]</span> step {results.length}/{total}
          </p>
          <div className="row wrap">
            <button onClick={() => sim.setPlaying(!sim.running)} disabled={queue.length === 0}>
              {sim.running ? '❚❚ Pause' : '▶ Play'}
            </button>
            <button onClick={sim.step} disabled={sim.running || queue.length === 0}>
              ▸ Step
            </button>
            <button onClick={sim.reset}>↺ Reset</button>
          </div>
          <div className="row wrap">
            <button onClick={() => sim.addRandom(10)}>+ 10 random txs</button>
            <label className="inline">
              Speed
              <select value={sim.speed} onChange={(e) => sim.setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => (
                  <option key={s.ms} value={s.ms}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <dl className="facts stats">
            <dt>TXS</dt>
            <dd>{state.stats.txs}</dd>
            <dt>CONFIRMED</dt>
            <dd className="good">{state.stats.confirmed}</dd>
            <dt>SCALPS BLOCKED</dt>
            <dd className="bad">{state.stats.blocked}</dd>
            <dt>VOLUME</dt>
            <dd>{formatUsdc(state.stats.volume)} USDC</dd>
            <dt>VENUE EARNED</dt>
            <dd>{formatUsdc(state.stats.venueEarned)} USDC</dd>
            <dt>ARTIST ROYALTIES</dt>
            <dd className="gold">{formatUsdc(state.stats.artistEarned)} USDC</dd>
          </dl>
        </section>

        <section className="card sim">
          <h2>S2 · Wallets (synthetic)</h2>
          <div className="table-scroll">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Wallet</th>
                  <th>USDC</th>
                  <th>Tickets</th>
                </tr>
              </thead>
              <tbody>
                {state.actors.map((a) => {
                  const before = prev?.actors.find((p) => p.id === a.id)?.usdc ?? a.usdc
                  const delta = a.usdc - before
                  const held = state.tickets.filter((t) => t.owner === a.id || t.listing?.seller === a.id)
                  return (
                    <tr key={a.id}>
                      <td>
                        <span className={`role ${a.role}`}>{a.role}</span> {a.name}
                        <div className="muted small">{shortKey(a.key)}</div>
                      </td>
                      <td>
                        {formatUsdc(a.usdc)}
                        {delta !== 0 && (
                          <div className={`delta ${delta > 0 ? 'up' : 'down'}`}>
                            {delta > 0 ? '+' : '−'}
                            {formatUsdc(Math.abs(delta))}
                          </div>
                        )}
                      </td>
                      <td>
                        {held.length === 0 && <span className="muted">—</span>}
                        {held.map((t) => (
                          <span key={t.serial} className={t.listing ? 'chip listed' : 'chip'}>
                            #{String(t.serial).padStart(4, '0')}
                            {t.listing ? '*' : ''}
                          </span>
                        ))}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">* listed in escrow</p>
        </section>

        <ActivityLog entries={sim.log} simulated />
      </div>

      <div className="column wide">
        <section className="card sim">
          <h2>S3 · Event and tickets</h2>
          {!ev && (
            <p className="muted">
              &gt; press ▶ Play to start the simulation<span className="cursor">█</span>
            </p>
          )}
          {ev && (
            <>
              <dl className="facts">
                <dt>EVENT</dt>
                <dd>
                  {ev.name} <span className="muted">@ {nameOf(state, ev.venue)} · {shortKey(ev.address)}</span>
                </dd>
                <dt>FACE VALUE</dt>
                <dd>{formatUsdc(ev.faceValue)} USDC</dd>
                <dt>RESALE CAP</dt>
                <dd>
                  {formatUsdc(resaleCap(ev.faceValue))} USDC <span className="muted">({RESALE_CAP_PERCENT}%)</span>
                </dd>
                <dt>SOLD</dt>
                <dd>
                  <span className="meter">[{bar(ev.minted, ev.maxSupply)}]</span> {ev.minted}/{ev.maxSupply}
                </dd>
                <dt>ARTIST</dt>
                <dd>
                  {nameOf(state, ev.artist)} <span className="muted">gets {ARTIST_MARKUP_SHARE_PERCENT}% of markup</span>
                </dd>
              </dl>
              <div className="ticket-grid">
                {state.tickets.map((t) => (
                  <div key={t.serial} className="ticket-cell">
                    <AsciiTicket
                      serial={t.serial}
                      status={t.listing ? 'listed' : 'owned'}
                      stamp={t.listing ? ' LISTED ' : ` ${nameOf(state, t.owner).split(' ').pop()}`}
                    />
                    <div className="small muted">
                      {t.listing
                        ? `${nameOf(state, t.listing.seller)} · ${formatUsdc(t.listing.price)} USDC`
                        : `held by ${nameOf(state, t.owner)}`}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="card sim">
          <h2>S4 · Transaction inspector</h2>
          {!last && <p className="muted">&gt; no transactions yet</p>}
          {last && <TxInspector result={last} state={state} />}
        </section>

        <section className="card sim">
          <h2>S5 · Up next</h2>
          <ol className="queue">
            {queue.length === 0 && <li className="muted">&gt; queue empty · add random txs or reset</li>}
            {queue.slice(0, 8).map((a, i) => (
              <li key={i} className={i === 0 ? 'next' : ''}>
                <span>
                  {i === 0 ? '► ' : '  '}
                  {describe(state, a)}
                </span>
                {a.note && <span className="muted small">{'    '}{a.note}</span>}
              </li>
            ))}
            {queue.length > 8 && <li className="muted">{`  … ${queue.length - 8} more`}</li>}
          </ol>
        </section>
      </div>
    </main>
  )
}

function TxInspector({ result, state }: { result: SimResult; state: SimState }) {
  const tag = result.ok ? '[ OK ]' : result.blocked ? '[BLOCKED]' : '[FAIL]'
  return (
    <div className={`inspector ${result.ok ? 'ok' : result.blocked ? 'blocked' : 'err'}`}>
      <p className="inspector-head">
        <strong>{tag}</strong> tx {result.step} · {result.label}
      </p>
      {result.note && <p className="hint">{result.note}</p>}
      <dl className="facts">
        <dt>PROGRAM</dt>
        <dd>{result.program}</dd>
        <dt>INSTRUCTION</dt>
        <dd>{result.instruction}</dd>
        <dt>SLOT</dt>
        <dd>{result.slot.toLocaleString()}</dd>
        <dt>SIGNATURE</dt>
        <dd>{result.sig ? `${result.sig.slice(0, 22)}…` : <span className="muted">none · rejected in simulation</span>}</dd>
        <dt>RESULT</dt>
        <dd className={result.ok ? 'good' : 'bad'}>{result.detail}</dd>
      </dl>
      {result.flows.length > 0 && (
        <pre className="flows">
          {result.flows
            .map((f) => `${nameOf(state, f.from).padEnd(16).slice(0, 16)} ──${f.amount.padStart(14, '─')}──▶ ${nameOf(state, f.to)}`)
            .join('\n')}
        </pre>
      )}
      {result.flows.length === 0 && !result.ok && <pre className="flows bad">{'  ✗ state rolled back · no funds or tickets moved'}</pre>}
    </div>
  )
}
