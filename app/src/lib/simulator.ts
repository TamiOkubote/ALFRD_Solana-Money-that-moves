import { RESALE_CAP_PERCENT, formatUsdc } from './config'
import { isRuleRejection } from './ascii'

/** Client-side replica of the on-chain rules, driven by synthetic wallets. Nothing here touches the network. */

export const ARTIST_MARKUP_SHARE_PERCENT = 50
export const usdc = (n: number): number => Math.round(n * 1_000_000)
const serialTag = (serial: number) => `#${String(serial).padStart(4, '0')}`

export type Rng = () => number

/** Deterministic PRNG so a seed always replays the same simulation. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const base58 = (rng: Rng, len: number) => Array.from({ length: len }, () => B58[Math.floor(rng() * 58)]).join('')
const fakeKey = (rng: Rng) => base58(rng, 44)
const fakeSig = (rng: Rng) => base58(rng, 88)

export type Role = 'venue' | 'artist' | 'fan' | 'scalper'
export interface Actor {
  id: string
  name: string
  role: Role
  key: string
  usdc: number
}
export interface SimTicket {
  mint: string
  serial: number
  /** Actor id, or `escrow` while listed. */
  owner: string
  listing: { seller: string; price: number } | null
}
export interface SimEvent {
  address: string
  name: string
  venue: string
  artist: string
  faceValue: number
  maxSupply: number
  minted: number
}
export interface SimStats {
  txs: number
  confirmed: number
  blocked: number
  volume: number
  artistEarned: number
  venueEarned: number
}
export interface SimState {
  actors: Actor[]
  event: SimEvent | null
  tickets: SimTicket[]
  stats: SimStats
  slot: number
}

type Base = { by: string; note?: string }
export type SimAction =
  | (Base & { kind: 'createEvent'; artist: string; name: string; faceValue: number; maxSupply: number })
  | (Base & { kind: 'mint' })
  | (Base & { kind: 'p2p'; to: string; serial: number })
  | (Base & { kind: 'externalEscrow'; serial: number })
  | (Base & { kind: 'spoofHook'; serial: number })
  | (Base & { kind: 'list'; serial: number; price: number })
  | (Base & { kind: 'cancel'; serial: number })
  | (Base & { kind: 'buy'; serial: number; maxPrice: number })

export interface Flow {
  from: string
  to: string
  amount: string
}
export interface SimResult {
  step: number
  ok: boolean
  blocked: boolean
  label: string
  note?: string
  instruction: string
  program: string
  detail: string
  sig?: string
  slot: number
  flows: Flow[]
}

export const INSTRUCTION: Record<SimAction['kind'], { ix: string; program: string }> = {
  createEvent: { ix: 'create_event', program: 'anti_scalp_tickets' },
  mint: { ix: 'mint_ticket', program: 'anti_scalp_tickets' },
  p2p: { ix: 'transfer_checked', program: 'Token-2022 → ticket_hook' },
  externalEscrow: { ix: 'transfer_checked', program: 'Token-2022 → ticket_hook' },
  spoofHook: { ix: 'execute (direct)', program: 'ticket_hook' },
  list: { ix: 'list_ticket', program: 'anti_scalp_tickets' },
  cancel: { ix: 'cancel_listing', program: 'anti_scalp_tickets' },
  buy: { ix: 'buy_ticket', program: 'anti_scalp_tickets' },
}

const ACTORS: Omit<Actor, 'key'>[] = [
  { id: 'venue', name: 'Pixel Basement', role: 'venue', usdc: 0 },
  { id: 'artist', name: 'Lo-Fi Larry', role: 'artist', usdc: 0 },
  { id: 'alice', name: 'Alice', role: 'fan', usdc: usdc(200) },
  { id: 'bob', name: 'Bob', role: 'fan', usdc: usdc(200) },
  { id: 'dave', name: 'Dave', role: 'fan', usdc: usdc(200) },
  { id: 'erin', name: 'Erin', role: 'fan', usdc: usdc(200) },
  { id: 'frank', name: 'Frank', role: 'fan', usdc: usdc(200) },
  { id: 'grace', name: 'Grace', role: 'fan', usdc: usdc(200) },
  { id: 'sam', name: 'Scalper Sam', role: 'scalper', usdc: usdc(1000) },
]

export function initialState(rng: Rng): SimState {
  return {
    actors: ACTORS.map((a) => ({ ...a, key: fakeKey(rng) })),
    event: null,
    tickets: [],
    stats: { txs: 0, confirmed: 0, blocked: 0, volume: 0, artistEarned: 0, venueEarned: 0 },
    slot: 280_000_000 + Math.floor(rng() * 1_000_000),
  }
}

/** Scripted run that exercises every instruction and every anti-scalp rule. */
export function scenario(): SimAction[] {
  return [
    { kind: 'createEvent', by: 'venue', artist: 'artist', name: 'Lo-Fi Larry live', faceValue: usdc(50), maxSupply: 5, note: 'Venue opens a 5-ticket gig at 50 USDC' },
    { kind: 'mint', by: 'alice', note: 'Primary sale at face value, paid to the venue' },
    { kind: 'mint', by: 'bob' },
    { kind: 'mint', by: 'sam', note: 'A scalper buys in, hoping to flip it' },
    { kind: 'p2p', by: 'sam', to: 'dave', serial: 2, note: 'Off-platform sale: wallet-to-wallet transfer' },
    { kind: 'externalEscrow', by: 'sam', serial: 2, note: 'Sending the ticket to an outside marketplace escrow' },
    { kind: 'spoofHook', by: 'sam', serial: 2, note: 'Calling the transfer hook directly to fake approval' },
    { kind: 'list', by: 'sam', serial: 2, price: usdc(150), note: 'Listing at 3x face value' },
    { kind: 'list', by: 'sam', serial: 2, price: usdc(55), note: 'Listing at the 110% cap is allowed' },
    { kind: 'cancel', by: 'bob', serial: 2, note: "Someone else tries to cancel Sam's listing" },
    { kind: 'cancel', by: 'sam', serial: 2, note: 'Seller cancels; ticket returns from escrow' },
    { kind: 'list', by: 'alice', serial: 0, price: usdc(55), note: "Alice can't make the gig, so she resells" },
    { kind: 'buy', by: 'alice', serial: 0, maxPrice: usdc(55), note: 'Wash trade: buying your own listing' },
    { kind: 'buy', by: 'dave', serial: 0, maxPrice: usdc(52), note: 'Buyer slippage guard: price above max' },
    { kind: 'buy', by: 'dave', serial: 0, maxPrice: usdc(55), note: '5 USDC markup → 2.50 to Alice, 2.50 to the artist' },
    { kind: 'p2p', by: 'dave', to: 'alice', serial: 0, note: 'Resold tickets stay locked to the escrow' },
    { kind: 'list', by: 'bob', serial: 1, price: usdc(52), note: 'Bob resells at a smaller markup' },
    { kind: 'buy', by: 'erin', serial: 1, maxPrice: usdc(55) },
    { kind: 'mint', by: 'frank' },
    { kind: 'mint', by: 'grace' },
    { kind: 'mint', by: 'erin', note: 'Supply is capped at 5' },
    { kind: 'list', by: 'frank', serial: 3, price: usdc(50), note: 'Resale at face value: no markup, artist gets 0' },
    { kind: 'buy', by: 'dave', serial: 3, maxPrice: usdc(50) },
  ]
}

class Rejected extends Error {}
const reject = (code: string, msg: string): never => {
  throw new Rejected(`${code}: ${msg}`)
}

export const nameOf = (s: SimState, id: string): string =>
  id === 'escrow' ? 'escrow vault' : id === 'mint' ? 'ticket mint' : id === 'market' ? 'outside marketplace' : (s.actors.find((a) => a.id === id)?.name ?? id)

export function describe(s: SimState, a: SimAction): string {
  const who = nameOf(s, a.by)
  switch (a.kind) {
    case 'createEvent':
      return `${who} creates "${a.name}" · ${formatUsdc(a.faceValue)} USDC × ${a.maxSupply}`
    case 'mint':
      return `${who} buys a primary ticket`
    case 'p2p':
      return `${who} sends ${serialTag(a.serial)} straight to ${nameOf(s, a.to)}`
    case 'externalEscrow':
      return `${who} moves ${serialTag(a.serial)} to an outside marketplace`
    case 'spoofHook':
      return `${who} calls the transfer hook directly`
    case 'list':
      return `${who} lists ${serialTag(a.serial)} for ${formatUsdc(a.price)} USDC`
    case 'cancel':
      return `${who} cancels listing ${serialTag(a.serial)}`
    case 'buy':
      return `${who} buys resale ${serialTag(a.serial)} (max ${formatUsdc(a.maxPrice)})`
  }
}

export const resaleCap = (faceValue: number): number => Math.floor((faceValue * RESALE_CAP_PERCENT) / 100)

/** Returns the seller and artist shares for a resale, matching `buy_ticket`. */
export function splitResale(price: number, faceValue: number): { seller: number; artist: number } {
  const markup = Math.max(price - faceValue, 0)
  const artist = Math.floor((markup * ARTIST_MARKUP_SHARE_PERCENT) / 100)
  return { seller: price - artist, artist }
}

function execute(s: SimState, a: SimAction, flows: Flow[], rng: Rng) {
  const actor = (id: string) => s.actors.find((x) => x.id === id) ?? reject('AccountNotFound', `unknown wallet ${id}`)
  const pay = (from: string, to: string, amount: number) => {
    const payer = actor(from)
    if (payer.usdc < amount) reject('InsufficientFunds', 'Token-2022: insufficient USDC balance')
    payer.usdc -= amount
    actor(to).usdc += amount
    flows.push({ from, to, amount: `${formatUsdc(amount)} USDC` })
  }
  const event = () => s.event ?? reject('AccountNotInitialized', 'event account does not exist')
  const ticket = (serial: number) =>
    s.tickets.find((t) => t.serial === serial) ?? reject('AccountNotInitialized', `ticket ${serialTag(serial)} does not exist`)
  const owned = (serial: number) => {
    const t = ticket(serial)
    if (t.owner !== a.by) reject('OwnerMismatch', 'source token account is not owned by the signer')
    return t
  }
  const move = (t: SimTicket, to: string) => {
    flows.push({ from: t.owner, to, amount: `ticket ${serialTag(t.serial)}` })
    t.owner = to
  }

  switch (a.kind) {
    case 'createEvent':
      if (a.faceValue <= 0) reject('InvalidFaceValue', 'Face value must be greater than zero')
      if (a.maxSupply <= 0) reject('InvalidMaxSupply', 'Max supply must be greater than zero')
      if (a.name.length > 64) reject('NameTooLong', 'Event name is too long')
      s.event = { address: fakeKey(rng), name: a.name, venue: a.by, artist: a.artist, faceValue: a.faceValue, maxSupply: a.maxSupply, minted: 0 }
      s.tickets = []
      return
    case 'mint': {
      const ev = event()
      if (ev.minted >= ev.maxSupply) reject('SoldOut', 'All tickets for this event have been minted')
      pay(a.by, ev.venue, ev.faceValue)
      const t: SimTicket = { mint: fakeKey(rng), serial: ev.minted, owner: 'mint', listing: null }
      s.tickets.push(t)
      move(t, a.by)
      ev.minted += 1
      s.stats.volume += ev.faceValue
      s.stats.venueEarned += ev.faceValue
      return
    }
    case 'p2p':
    case 'externalEscrow':
      owned(a.serial)
      return reject('TransferNotThroughEscrow', 'Ticket transfers must go through the resale escrow vault')
    case 'spoofHook':
      ticket(a.serial)
      return reject('IsNotCurrentlyTransferring', 'The transfer hook was invoked outside of a token transfer')
    case 'list': {
      const ev = event()
      const t = owned(a.serial)
      if (a.price <= 0) reject('InvalidPrice', 'Price must be greater than zero')
      if (a.price > resaleCap(ev.faceValue)) reject('PriceExceedsResaleCap', 'Listing price exceeds 110% of face value')
      move(t, 'escrow')
      t.listing = { seller: a.by, price: a.price }
      return
    }
    case 'cancel': {
      const t = ticket(a.serial)
      const listing = t.listing ?? reject('AccountNotInitialized', 'listing account does not exist')
      if (listing.seller !== a.by) reject('ConstraintHasOne', 'A has one constraint was violated (seller)')
      move(t, a.by)
      t.listing = null
      return
    }
    case 'buy': {
      const ev = event()
      const t = ticket(a.serial)
      const listing = t.listing ?? reject('AccountNotInitialized', 'listing account does not exist')
      if (listing.seller === a.by) reject('CannotBuyOwnListing', 'Sellers cannot buy their own listing')
      if (listing.price > a.maxPrice) reject('PriceAboveMaximum', "Listing price is above the buyer's maximum")
      const split = splitResale(listing.price, ev.faceValue)
      pay(a.by, listing.seller, split.seller)
      if (split.artist > 0) pay(a.by, ev.artist, split.artist)
      move(t, a.by)
      t.listing = null
      s.stats.volume += listing.price
      s.stats.artistEarned += split.artist
      return
    }
  }
}

/** Applies one action. Rejected actions leave balances and tickets untouched, like a failed transaction. */
export function apply(prev: SimState, a: SimAction, rng: Rng): { state: SimState; result: SimResult } {
  const next = structuredClone(prev)
  const flows: Flow[] = []
  const { ix, program } = INSTRUCTION[a.kind]
  const base = { step: prev.stats.txs + 1, label: describe(prev, a), note: a.note, instruction: ix, program }
  const slot = prev.slot + 1 + Math.floor(rng() * 3)
  try {
    execute(next, a, flows, rng)
    next.slot = slot
    next.stats.txs += 1
    next.stats.confirmed += 1
    return { state: next, result: { ...base, ok: true, blocked: false, detail: 'Confirmed', sig: fakeSig(rng), slot, flows } }
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e)
    const blocked = isRuleRejection(detail)
    const failed = structuredClone(prev)
    failed.slot = slot
    failed.stats.txs += 1
    if (blocked) failed.stats.blocked += 1
    return { state: failed, result: { ...base, ok: false, blocked, detail, slot, flows: [] } }
  }
}

const pick = <T,>(rng: Rng, xs: T[]): T => xs[Math.floor(rng() * xs.length)]

/** Generates plausible market activity (including scalping attempts) from the projected state. */
export function randomActions(start: SimState, rng: Rng, count: number): SimAction[] {
  let s = start
  const out: SimAction[] = []
  const fans = start.actors.filter((x) => x.role === 'fan' || x.role === 'scalper').map((x) => x.id)
  for (let i = 0; i < count; i++) {
    let a: SimAction
    const ev = s.event
    if (!ev) {
      a = { kind: 'createEvent', by: 'venue', artist: 'artist', name: 'Pixel Basement late show', faceValue: usdc(40), maxSupply: 8 }
    } else {
      const held = s.tickets.filter((t) => t.owner !== 'escrow')
      const listed = s.tickets.filter((t) => t.listing)
      const roll = rng()
      if (roll < 0.25 && ev.minted < ev.maxSupply + 1) a = { kind: 'mint', by: pick(rng, fans) }
      else if (roll < 0.5 && held.length) {
        const t = pick(rng, held)
        const price = Math.round((ev.faceValue * (0.9 + rng() * 0.5)) / 10_000) * 10_000
        a = { kind: 'list', by: t.owner, serial: t.serial, price }
      } else if (roll < 0.75 && listed.length) {
        const t = pick(rng, listed)
        const buyer = pick(rng, fans)
        const maxPrice = rng() < 0.15 ? ev.faceValue : t.listing!.price
        a = { kind: 'buy', by: buyer, serial: t.serial, maxPrice }
      } else if (roll < 0.85 && listed.length) {
        const t = pick(rng, listed)
        a = { kind: 'cancel', by: rng() < 0.7 ? t.listing!.seller : pick(rng, fans), serial: t.serial }
      } else if (held.length) {
        const t = pick(rng, held)
        a = rng() < 0.7 ? { kind: 'p2p', by: t.owner, to: pick(rng, fans), serial: t.serial } : { kind: 'externalEscrow', by: t.owner, serial: t.serial }
      } else a = { kind: 'mint', by: pick(rng, fans) }
    }
    out.push(a)
    s = apply(s, a, rng).state
  }
  return out
}
