import { AnchorProvider, Program } from '@coral-xyz/anchor'
import { PublicKey } from '@solana/web3.js'
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import idl from '../idl/anti_scalp_tickets.json'
import hookIdl from '../idl/ticket_hook.json'
import type { AntiScalpTickets } from '../idl/anti_scalp_tickets'

export type EscrowProgram = Program<AntiScalpTickets>

export const PROGRAM_ID = new PublicKey(idl.address)
export const HOOK_PROGRAM_ID = new PublicKey(hookIdl.address)

export const getProgram = (provider: AnchorProvider): EscrowProgram =>
  new Program<AntiScalpTickets>(idl as AntiScalpTickets, provider)

const seed = (s: string) => new TextEncoder().encode(s)
const pda = (seeds: Uint8Array[], programId = PROGRAM_ID) =>
  PublicKey.findProgramAddressSync(seeds, programId)[0]

export const eventPda = (venue: PublicKey, eventId: bigint) => {
  const id = new Uint8Array(8)
  new DataView(id.buffer).setBigUint64(0, eventId, true)
  return pda([seed('event'), venue.toBytes(), id])
}
export const ticketPda = (mint: PublicKey) => pda([seed('ticket'), mint.toBytes()])
export const listingPda = (mint: PublicKey) => pda([seed('listing'), mint.toBytes()])
export const escrowAuthorityPda = (mint: PublicKey) => pda([seed('escrow'), mint.toBytes()])
export const extraAccountMetasPda = (mint: PublicKey) =>
  pda([seed('extra-account-metas'), mint.toBytes()], HOOK_PROGRAM_ID)
export const escrowVault = (mint: PublicKey) =>
  getAssociatedTokenAddressSync(mint, escrowAuthorityPda(mint), true, TOKEN_2022_PROGRAM_ID)
export const ticketAta = (mint: PublicKey, owner: PublicKey) =>
  getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID)
