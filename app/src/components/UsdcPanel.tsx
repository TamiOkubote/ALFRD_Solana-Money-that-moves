import { useEffect, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { getAssociatedTokenAddressSync } from '@solana/spl-token'
import { useProvider } from '../lib/useProvider'
import { createDemoUsdc, mintDemoUsdc } from '../lib/actions'
import type { RunAction } from '../lib/activity'
import { explorerUrl, formatUsdc, shortKey, toBaseUnits } from '../lib/config'

interface Props {
  usdcMint: string
  setUsdcMint: (mint: string) => void
  run: RunAction
  refreshKey: number
}

export function UsdcPanel({ usdcMint, setUsdcMint, run, refreshKey }: Props) {
  const provider = useProvider()
  const [balance, setBalance] = useState<string>('—')
  const [recipient, setRecipient] = useState('')
  const [amount, setAmount] = useState('1000')

  useEffect(() => {
    if (!provider || !usdcMint) return setBalance('—')
    ;(async () => {
      try {
        const mint = new PublicKey(usdcMint)
        const info = await provider.connection.getAccountInfo(mint)
        if (!info) return setBalance('mint not found')
        const ata = getAssociatedTokenAddressSync(mint, provider.wallet.publicKey, true, info.owner)
        const bal = await provider.connection.getTokenAccountBalance(ata)
        setBalance(formatUsdc(BigInt(bal.value.amount)))
      } catch {
        setBalance('0.00')
      }
    })()
  }, [provider, usdcMint, refreshKey])

  return (
    <section className="card">
      <h2>01 · Payment token</h2>
      <label>
        USDC mint
        <input value={usdcMint} onChange={(e) => setUsdcMint(e.target.value.trim())} placeholder="USDC mint address" />
      </label>
      <p className="balance">
        BALANCE <strong>{balance}</strong> <span className="muted">USDC</span>
        {usdcMint && (
          <>
            {' · '}
            <a href={explorerUrl('address', usdcMint)} target="_blank" rel="noreferrer">
              {shortKey(usdcMint)}
            </a>
          </>
        )}
      </p>
      <button
        className="block"
        disabled={!provider}
        onClick={() =>
          provider &&
          run('Create demo USDC mint', async () => {
            const res = await createDemoUsdc(provider)
            setUsdcMint(res.mint.toBase58())
            return res
          }, (r) => r.sig)
        }
      >
        + Create demo USDC (1,000 to me)
      </button>
      <div className="row">
        <input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} placeholder="Recipient wallet (blank = me)" />
        <input className="narrow" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button
          disabled={!provider || !usdcMint}
          onClick={() =>
            provider &&
            run('Mint demo USDC', () =>
              mintDemoUsdc(
                provider,
                new PublicKey(usdcMint),
                recipient ? new PublicKey(recipient) : provider.wallet.publicKey,
                toBaseUnits(amount),
              ),
            )
          }
        >
          Mint
        </button>
      </div>
      <p className="muted small">Minting only works for mints your wallet controls (e.g. the demo mint above).</p>
    </section>
  )
}
