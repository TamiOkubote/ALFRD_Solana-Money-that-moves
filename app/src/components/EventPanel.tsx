import { useCallback, useEffect, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { TOKEN_2022_PROGRAM_ID, unpackAccount } from '@solana/spl-token'
import { useProvider } from '../lib/useProvider'
import { getProgram, listingPda, ticketAta } from '../lib/program'
import {
  attemptDirectTransfer,
  buyTicket,
  cancelListing,
  listTicket,
  mintTicket,
  type EventInfo,
} from '../lib/actions'
import type { RunAction } from '../lib/activity'
import { bar } from '../lib/ascii'
import { AsciiTicket } from './AsciiTicket'
import { RESALE_CAP_PERCENT, explorerUrl, formatUsdc, shortKey, toBaseUnits, toInputValue } from '../lib/config'

interface EventRow extends EventInfo {
  name: string
  maxSupply: number
  minted: number
}

interface TicketRow {
  mint: PublicKey
  serial: number
  owned: boolean
  listing: { seller: PublicKey; price: number } | null
}

interface Props {
  selected: string
  setSelected: (event: string) => void
  run: RunAction
  refreshKey: number
}

export function EventPanel({ selected, setSelected, run, refreshKey }: Props) {
  const provider = useProvider()
  const [events, setEvents] = useState<EventRow[]>([])
  const [tickets, setTickets] = useState<TicketRow[]>([])
  const [loadError, setLoadError] = useState('')

  const event = events.find((e) => e.address.toBase58() === selected)

  const loadEvents = useCallback(async () => {
    if (!provider) return
    try {
      const all = await getProgram(provider).account.event.all()
      setEvents(
        all
          .map(({ publicKey, account }) => ({
            address: publicKey,
            venue: account.venue,
            artist: account.artist,
            usdcMint: account.usdcMint,
            faceValue: account.faceValue.toNumber(),
            name: account.name,
            maxSupply: account.maxSupply,
            minted: account.minted,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
      setLoadError('')
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }, [provider])

  const loadTickets = useCallback(async () => {
    if (!provider || !selected) return setTickets([])
    const program = getProgram(provider)
    const me = provider.wallet.publicKey
    const all = await program.account.ticket.all([{ memcmp: { offset: 8, bytes: selected } }])
    const mints = all.map((t) => t.account.mint)
    const chunks = Array.from({ length: Math.ceil(mints.length / 100) }, (_, i) => mints.slice(i * 100, i * 100 + 100))
    const [listings, atas] = await Promise.all([
      Promise.all(chunks.map((c) => program.account.listing.fetchMultiple(c.map(listingPda)))).then((r) => r.flat()),
      Promise.all(chunks.map((c) => provider.connection.getMultipleAccountsInfo(c.map((m) => ticketAta(m, me))))).then(
        (r) => r.flat(),
      ),
    ])
    setTickets(
      all
        .map((t, i) => {
          const ata = atas[i]
          const owned =
            !!ata && unpackAccount(ticketAta(mints[i], me), ata, TOKEN_2022_PROGRAM_ID).amount === BigInt(1)
          const listing = listings[i]
          return {
            mint: mints[i],
            serial: t.account.serial,
            owned,
            listing: listing ? { seller: listing.seller, price: listing.price.toNumber() } : null,
          }
        })
        .sort((a, b) => a.serial - b.serial),
    )
  }, [provider, selected])

  useEffect(() => {
    loadEvents()
  }, [loadEvents, refreshKey])
  useEffect(() => {
    loadTickets().catch((e) => setLoadError(String(e)))
  }, [loadTickets, refreshKey])

  if (!provider) return (
      <section className="card">
        <h2>03 · Fans: buy, resell, try to scalp</h2>
        <p className="muted">&gt; connect a wallet to browse gigs<span className="cursor">█</span></p>
      </section>
    )

  return (
    <section className="card">
      <h2>03 · Fans: buy, resell, try to scalp</h2>
      <label>
        Event
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Select an event…</option>
          {events.map((e) => (
            <option key={e.address.toBase58()} value={e.address.toBase58()}>
              {e.name} — {formatUsdc(e.faceValue)} USDC ({shortKey(e.address)})
            </option>
          ))}
        </select>
      </label>
      {loadError && <p className="error">{loadError}</p>}

      {event && (
        <>
          <dl className="facts">
            <dt>FACE VALUE</dt>
            <dd>{formatUsdc(event.faceValue)} USDC</dd>
            <dt>RESALE CAP</dt>
            <dd>
              {formatUsdc(Math.floor((event.faceValue * RESALE_CAP_PERCENT) / 100))} USDC{' '}
              <span className="muted">({RESALE_CAP_PERCENT}%)</span>
            </dd>
            <dt>SOLD</dt>
            <dd>
              <span className="meter">[{bar(event.minted, event.maxSupply)}]</span> {event.minted}/{event.maxSupply}
            </dd>
            <dt>ARTIST</dt>
            <dd>
              <a href={explorerUrl('address', event.artist.toBase58())} target="_blank" rel="noreferrer">
                {shortKey(event.artist)}
              </a>{' '}
              <span className="muted">gets 50% of markup</span>
            </dd>
          </dl>
          <button
            disabled={event.minted >= event.maxSupply}
            onClick={() => run('Buy ticket at face value', () => mintTicket(provider, event), (r) => r.sig)}
          >
            {event.minted >= event.maxSupply ? 'SOLD OUT' : `> Buy ticket · ${formatUsdc(event.faceValue)} USDC`}
          </button>

          <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((t) => (
                <TicketActions key={t.mint.toBase58()} ticket={t} event={event} run={run} />
              ))}
              {tickets.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted">
                    &gt; no tickets sold yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </>
      )}
    </section>
  )
}

function TicketActions({ ticket, event, run }: { ticket: TicketRow; event: EventRow; run: RunAction }) {
  const provider = useProvider()!
  const me = provider.wallet.publicKey
  const [price, setPrice] = useState(toInputValue(Math.floor((event.faceValue * RESALE_CAP_PERCENT) / 100)))
  const [recipient, setRecipient] = useState('')
  const mySale = ticket.listing?.seller.equals(me)

  const status = ticket.listing
    ? `Listed for ${formatUsdc(ticket.listing.price)} USDC${mySale ? ' (yours)' : ''}`
    : ticket.owned
      ? 'You own this'
      : 'Held by another fan'

  return (
    <tr>
      <td>
        <AsciiTicket serial={ticket.serial} status={ticket.listing ? 'listed' : ticket.owned ? 'owned' : 'held'} />
        <a className="small" href={explorerUrl('address', ticket.mint.toBase58())} target="_blank" rel="noreferrer">
          {shortKey(ticket.mint)}
        </a>
      </td>
      <td>{status}</td>
      <td className="actions">
        {ticket.owned && (
          <>
            <div className="row">
              <input className="narrow" value={price} onChange={(e) => setPrice(e.target.value)} />
              <button
                onClick={() =>
                  run(`List #${ticket.serial} for ${price} USDC`, () =>
                    listTicket(provider, event.address, ticket.mint, toBaseUnits(price)),
                  )
                }
              >
                List
              </button>
              <span className="muted small">max {formatUsdc(Math.floor((event.faceValue * RESALE_CAP_PERCENT) / 100))}</span>
            </div>
            <div className="row">
              <input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} placeholder="Friend's wallet" />
              <button
                className="danger"
                disabled={!recipient}
                onClick={() =>
                  run(`Direct P2P transfer of #${ticket.serial}`, () =>
                    attemptDirectTransfer(provider, ticket.mint, new PublicKey(recipient)),
                  )
                }
              >
                Try P2P transfer
              </button>
            </div>
          </>
        )}
        {ticket.listing && mySale && (
          <button onClick={() => run(`Cancel listing #${ticket.serial}`, () => cancelListing(provider, ticket.mint))}>
            Cancel listing
          </button>
        )}
        {ticket.listing && !mySale && (
          <button
            onClick={() =>
              run(`Buy resale #${ticket.serial}`, () => buyTicket(provider, event, ticket.mint, ticket.listing!.seller, ticket.listing!.price))
            }
          >
            Buy for {formatUsdc(ticket.listing.price)} USDC
          </button>
        )}
      </td>
    </tr>
  )
}
