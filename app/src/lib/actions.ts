import { AnchorProvider, BN } from '@coral-xyz/anchor'
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  type Signer,
  type TransactionInstruction,
} from '@solana/web3.js'
import {
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
  getMint,
} from '@solana/spl-token'
import { USDC_DECIMALS } from './config'
import {
  HOOK_PROGRAM_ID,
  escrowAuthorityPda,
  escrowVault,
  eventPda,
  extraAccountMetasPda,
  getProgram,
  listingPda,
  ticketAta,
  ticketPda,
} from './program'

const computeBudget = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })

/** Extracts the program's error message from simulation logs, if present. */
function errorFromLogs(logs: string[] | null | undefined): string | undefined {
  for (const line of logs ?? []) {
    const match = line.match(/Error Code: (\w+)\. Error Number: \d+\. Error Message: (.*)\.?$/)
    if (match) return `${match[1]}: ${match[2]}`
  }
  return logs?.find((l) => l.includes('failed:'))
}

/** Simulates first so on-chain rejections surface with their program error, then sends. */
async function send(
  provider: AnchorProvider,
  instructions: TransactionInstruction[],
  signers: Signer[] = [],
): Promise<string> {
  const { connection, wallet } = provider
  const { blockhash } = await connection.getLatestBlockhash()
  const message = new TransactionMessage({
    payerKey: wallet.publicKey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message()
  const sim = await connection.simulateTransaction(new VersionedTransaction(message), {
    sigVerify: false,
    replaceRecentBlockhash: true,
  })
  if (sim.value.err) {
    throw new Error(errorFromLogs(sim.value.logs) ?? JSON.stringify(sim.value.err))
  }
  return provider.sendAndConfirm(new Transaction().add(...instructions), signers)
}

async function tokenProgramOf(provider: AnchorProvider, mint: PublicKey): Promise<PublicKey> {
  const info = await provider.connection.getAccountInfo(mint)
  if (!info) throw new Error(`Mint ${mint.toBase58()} not found`)
  return info.owner
}

/** Creates a test USDC-like mint (6 decimals) controlled by the wallet and mints 1,000 to it. */
export async function createDemoUsdc(provider: AnchorProvider): Promise<{ mint: PublicKey; sig: string }> {
  const payer = provider.wallet.publicKey
  const mint = Keypair.generate()
  const ata = getAssociatedTokenAddressSync(mint.publicKey, payer)
  const lamports = await getMinimumBalanceForRentExemptMint(provider.connection)
  const sig = await send(
    provider,
    [
      SystemProgram.createAccount({
        fromPubkey: payer,
        newAccountPubkey: mint.publicKey,
        space: MINT_SIZE,
        lamports,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(mint.publicKey, USDC_DECIMALS, payer, null),
      createAssociatedTokenAccountIdempotentInstruction(payer, ata, payer, mint.publicKey),
      createMintToInstruction(mint.publicKey, ata, payer, 1_000 * 10 ** USDC_DECIMALS),
    ],
    [mint],
  )
  return { mint: mint.publicKey, sig }
}

export async function mintDemoUsdc(
  provider: AnchorProvider,
  usdcMint: PublicKey,
  recipient: PublicKey,
  amount: number,
): Promise<string> {
  const payer = provider.wallet.publicKey
  const programId = await tokenProgramOf(provider, usdcMint)
  const ata = getAssociatedTokenAddressSync(usdcMint, recipient, true, programId)
  return send(provider, [
    createAssociatedTokenAccountIdempotentInstruction(payer, ata, recipient, usdcMint, programId),
    createMintToInstruction(usdcMint, ata, payer, amount, [], programId),
  ])
}

export async function createEvent(
  provider: AnchorProvider,
  args: { eventId: bigint; name: string; faceValue: number; maxSupply: number; artist: PublicKey; usdcMint: PublicKey },
): Promise<{ event: PublicKey; sig: string }> {
  const mint = await getMint(provider.connection, args.usdcMint, undefined, await tokenProgramOf(provider, args.usdcMint))
  if (mint.decimals !== USDC_DECIMALS) {
    throw new Error(`Payment mint must have ${USDC_DECIMALS} decimals like USDC (has ${mint.decimals})`)
  }
  const program = getProgram(provider)
  const venue = provider.wallet.publicKey
  const event = eventPda(venue, args.eventId)
  const ix = await program.methods
    .createEvent(new BN(args.eventId.toString()), args.name, new BN(args.faceValue), args.maxSupply)
    .accountsPartial({ venue, artist: args.artist, usdcMint: args.usdcMint, event })
    .instruction()
  return { event, sig: await send(provider, [ix]) }
}

export interface EventInfo {
  address: PublicKey
  venue: PublicKey
  artist: PublicKey
  usdcMint: PublicKey
  faceValue: number
}

export async function mintTicket(provider: AnchorProvider, event: EventInfo): Promise<{ mint: PublicKey; sig: string }> {
  const program = getProgram(provider)
  const buyer = provider.wallet.publicKey
  const usdcProgram = await tokenProgramOf(provider, event.usdcMint)
  const mint = Keypair.generate()
  const buyerUsdc = getAssociatedTokenAddressSync(event.usdcMint, buyer, true, usdcProgram)
  const ix = await program.methods
    .mintTicket()
    .accountsPartial({
      buyer,
      event: event.address,
      venue: event.venue,
      usdcMint: event.usdcMint,
      buyerUsdc,
      venueUsdc: getAssociatedTokenAddressSync(event.usdcMint, event.venue, true, usdcProgram),
      ticketMint: mint.publicKey,
      buyerTicket: ticketAta(mint.publicKey, buyer),
      ticket: ticketPda(mint.publicKey),
      extraAccountMetaList: extraAccountMetasPda(mint.publicKey),
      hookProgram: HOOK_PROGRAM_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      usdcTokenProgram: usdcProgram,
    })
    .instruction()
  const sig = await send(
    provider,
    [
      computeBudget(),
      createAssociatedTokenAccountIdempotentInstruction(buyer, buyerUsdc, buyer, event.usdcMint, usdcProgram),
      ix,
    ],
    [mint],
  )
  return { mint: mint.publicKey, sig }
}

export async function listTicket(
  provider: AnchorProvider,
  event: PublicKey,
  mint: PublicKey,
  price: number,
): Promise<string> {
  const program = getProgram(provider)
  const seller = provider.wallet.publicKey
  const ix = await program.methods
    .listTicket(new BN(price))
    .accountsPartial({
      seller,
      event,
      ticket: ticketPda(mint),
      ticketMint: mint,
      sellerTicket: ticketAta(mint, seller),
      escrowAuthority: escrowAuthorityPda(mint),
      escrowVault: escrowVault(mint),
      listing: listingPda(mint),
      extraAccountMetaList: extraAccountMetasPda(mint),
      hookProgram: HOOK_PROGRAM_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    })
    .instruction()
  return send(provider, [computeBudget(), ix])
}

export async function cancelListing(provider: AnchorProvider, mint: PublicKey): Promise<string> {
  const program = getProgram(provider)
  const seller = provider.wallet.publicKey
  const ix = await program.methods
    .cancelListing()
    .accountsPartial({
      seller,
      listing: listingPda(mint),
      ticketMint: mint,
      sellerTicket: ticketAta(mint, seller),
      escrowAuthority: escrowAuthorityPda(mint),
      escrowVault: escrowVault(mint),
      extraAccountMetaList: extraAccountMetasPda(mint),
      hookProgram: HOOK_PROGRAM_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    })
    .instruction()
  return send(provider, [computeBudget(), ix])
}

export async function buyTicket(
  provider: AnchorProvider,
  event: EventInfo,
  mint: PublicKey,
  seller: PublicKey,
  maxPrice: number,
): Promise<string> {
  const program = getProgram(provider)
  const buyer = provider.wallet.publicKey
  const usdcProgram = await tokenProgramOf(provider, event.usdcMint)
  const usdcAta = (owner: PublicKey) => getAssociatedTokenAddressSync(event.usdcMint, owner, true, usdcProgram)
  const ix = await program.methods
    .buyTicket(new BN(maxPrice))
    .accountsPartial({
      buyer,
      seller,
      event: event.address,
      ticket: ticketPda(mint),
      listing: listingPda(mint),
      artist: event.artist,
      usdcMint: event.usdcMint,
      buyerUsdc: usdcAta(buyer),
      sellerUsdc: usdcAta(seller),
      artistUsdc: usdcAta(event.artist),
      ticketMint: mint,
      escrowAuthority: escrowAuthorityPda(mint),
      escrowVault: escrowVault(mint),
      buyerTicket: ticketAta(mint, buyer),
      extraAccountMetaList: extraAccountMetasPda(mint),
      hookProgram: HOOK_PROGRAM_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      usdcTokenProgram: usdcProgram,
    })
    .instruction()
  return send(provider, [computeBudget(), ix])
}

/** Attempts a plain wallet-to-wallet Token-2022 transfer; the transfer hook should reject it. */
export async function attemptDirectTransfer(
  provider: AnchorProvider,
  mint: PublicKey,
  recipient: PublicKey,
): Promise<string> {
  const owner = provider.wallet.publicKey
  const destination = ticketAta(mint, recipient)
  return send(provider, [
    createAssociatedTokenAccountIdempotentInstruction(owner, destination, recipient, mint, TOKEN_2022_PROGRAM_ID),
    await createTransferCheckedWithTransferHookInstruction(
      provider.connection,
      ticketAta(mint, owner),
      mint,
      destination,
      owner,
      BigInt(1),
      0,
      [],
      'confirmed',
      TOKEN_2022_PROGRAM_ID,
    ),
  ])
}
