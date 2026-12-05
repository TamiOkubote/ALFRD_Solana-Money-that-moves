import { useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { useProvider } from '../lib/useProvider'
import { createEvent } from '../lib/actions'
import type { RunAction } from '../lib/activity'
import { RESALE_CAP_PERCENT, formatUsdc, toBaseUnits } from '../lib/config'

interface Props {
  usdcMint: string
  run: RunAction
  onCreated: (event: PublicKey) => void
}

export function CreateEventPanel({ usdcMint, run, onCreated }: Props) {
  const provider = useProvider()
  const [name, setName] = useState('Basement Show #1')
  const [faceValue, setFaceValue] = useState('50')
  const [maxSupply, setMaxSupply] = useState('100')
  const [artist, setArtist] = useState('')

  const capPreview = (() => {
    try {
      return formatUsdc(Math.floor((toBaseUnits(faceValue) * RESALE_CAP_PERCENT) / 100))
    } catch {
      return '—'
    }
  })()

  const submit = async () => {
    if (!provider) return
    const res = await run(
      'Create event',
      () =>
        createEvent(provider, {
          eventId: BigInt(Date.now()),
          name,
          faceValue: toBaseUnits(faceValue),
          maxSupply: Number(maxSupply),
          artist: new PublicKey(artist),
          usdcMint: new PublicKey(usdcMint),
        }),
      (r) => r.sig,
    )
    if (res) onCreated(res.event)
  }

  return (
    <section className="card">
      <h2>02 · Venue: new gig</h2>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
      </label>
      <div className="row">
        <label>
          Face value (USDC)
          <input value={faceValue} onChange={(e) => setFaceValue(e.target.value)} />
        </label>
        <label>
          Max supply
          <input value={maxSupply} onChange={(e) => setMaxSupply(e.target.value)} />
        </label>
      </div>
      <label>
        Opening artist wallet
        <input value={artist} onChange={(e) => setArtist(e.target.value.trim())} placeholder="Artist wallet address" />
      </label>
      <p className="hint">Resale cap {capPreview} USDC · artist gets 50% of any markup</p>
      <button disabled={!provider || !usdcMint || !artist} onClick={submit}>
        &gt; Create event
      </button>
    </section>
  )
}
