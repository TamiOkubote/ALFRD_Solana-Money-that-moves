import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAccount,
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { assert } from "chai";
import { AntiScalpTickets } from "../target/types/anti_scalp_tickets";
import { TicketHook } from "../target/types/ticket_hook";

const USDC = 1_000_000;
const FACE_VALUE = 50 * USDC;

describe("anti-scalp-tickets", () => {
  const envProvider = anchor.AnchorProvider.env();
  const provider = new anchor.AnchorProvider(
    new anchor.web3.Connection(envProvider.connection.rpcEndpoint, "confirmed"),
    envProvider.wallet,
    { commitment: "confirmed", preflightCommitment: "confirmed" }
  );
  anchor.setProvider(provider);
  const connection = provider.connection;
  const venue = (provider.wallet as anchor.Wallet).payer;

  const program = anchor.workspace
    .antiScalpTickets as Program<AntiScalpTickets>;
  const hookProgram = anchor.workspace.ticketHook as Program<TicketHook>;

  const artist = Keypair.generate();
  const fanA = Keypair.generate();
  const fanB = Keypair.generate();
  const scalperBuddy = Keypair.generate();
  const eventId = new BN(1);

  let usdcMint: PublicKey;
  let eventPda: PublicKey;
  let ticketMint: Keypair;

  const pda = (seeds: (Buffer | Uint8Array)[], programId = program.programId) =>
    PublicKey.findProgramAddressSync(seeds, programId)[0];
  const extraMetasPda = (mint: PublicKey) =>
    pda(
      [Buffer.from("extra-account-metas"), mint.toBuffer()],
      hookProgram.programId
    );
  const escrowAuthority = (mint: PublicKey) =>
    pda([Buffer.from("escrow"), mint.toBuffer()]);
  const escrowVault = (mint: PublicKey) =>
    getAssociatedTokenAddressSync(
      mint,
      escrowAuthority(mint),
      true,
      TOKEN_2022_PROGRAM_ID
    );
  const ticketAta = (mint: PublicKey, owner: PublicKey) =>
    getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);
  const usdcAta = (owner: PublicKey) =>
    getAssociatedTokenAddressSync(usdcMint, owner, true, TOKEN_PROGRAM_ID);
  const usdcBalance = async (owner: PublicKey) => {
    try {
      return Number((await getAccount(connection, usdcAta(owner))).amount);
    } catch {
      return 0;
    }
  };
  const ticketBalance = async (mint: PublicKey, owner: PublicKey) =>
    Number(
      (
        await getAccount(
          connection,
          ticketAta(mint, owner),
          "confirmed",
          TOKEN_2022_PROGRAM_ID
        )
      ).amount
    );
  const computeBudget = ComputeBudgetProgram.setComputeUnitLimit({
    units: 400_000,
  });

  async function expectFailure(action: () => Promise<unknown>, code: string) {
    try {
      await action();
    } catch (err: any) {
      const text = [String(err), JSON.stringify(err), ...(err.logs ?? [])].join(
        "\n"
      );
      assert.include(text, code, `expected failure with ${code}`);
      return;
    }
    assert.fail(`expected failure with ${code}, but the transaction succeeded`);
  }

  async function mintTicket(buyer: Keypair): Promise<Keypair> {
    const mint = Keypair.generate();
    await program.methods
      .mintTicket()
      .accountsPartial({
        buyer: buyer.publicKey,
        event: eventPda,
        venue: venue.publicKey,
        usdcMint,
        buyerUsdc: usdcAta(buyer.publicKey),
        venueUsdc: usdcAta(venue.publicKey),
        ticketMint: mint.publicKey,
        buyerTicket: ticketAta(mint.publicKey, buyer.publicKey),
        ticket: pda([Buffer.from("ticket"), mint.publicKey.toBuffer()]),
        extraAccountMetaList: extraMetasPda(mint.publicKey),
        hookProgram: hookProgram.programId,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        usdcTokenProgram: TOKEN_PROGRAM_ID,
      })
      .preInstructions([computeBudget])
      .signers([buyer, mint])
      .rpc();
    return mint;
  }

  function listTicket(seller: Keypair, mint: PublicKey, price: number) {
    return program.methods
      .listTicket(new BN(price))
      .accountsPartial({
        seller: seller.publicKey,
        event: eventPda,
        ticket: pda([Buffer.from("ticket"), mint.toBuffer()]),
        ticketMint: mint,
        sellerTicket: ticketAta(mint, seller.publicKey),
        escrowAuthority: escrowAuthority(mint),
        escrowVault: escrowVault(mint),
        listing: pda([Buffer.from("listing"), mint.toBuffer()]),
        extraAccountMetaList: extraMetasPda(mint),
        hookProgram: hookProgram.programId,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .preInstructions([computeBudget])
      .signers([seller])
      .rpc();
  }

  async function directTransfer(
    owner: Keypair,
    mint: PublicKey,
    destinationOwner: PublicKey
  ) {
    const destination = ticketAta(mint, destinationOwner);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(
        owner.publicKey,
        destination,
        destinationOwner,
        mint,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID
      ),
      await createTransferCheckedWithTransferHookInstruction(
        connection,
        ticketAta(mint, owner.publicKey),
        mint,
        destination,
        owner.publicKey,
        BigInt(1),
        0,
        [],
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      )
    );
    return sendAndConfirmTransaction(connection, tx, [owner]);
  }

  before(async () => {
    for (const kp of [fanA, fanB, scalperBuddy]) {
      const sig = await connection.requestAirdrop(
        kp.publicKey,
        10 * LAMPORTS_PER_SOL
      );
      await connection.confirmTransaction(sig, "confirmed");
    }

    usdcMint = await createMint(
      connection,
      venue,
      venue.publicKey,
      null,
      6,
      undefined,
      undefined,
      TOKEN_PROGRAM_ID
    );
    for (const fan of [fanA, fanB]) {
      const ata = await getOrCreateAssociatedTokenAccount(
        connection,
        venue,
        usdcMint,
        fan.publicKey
      );
      await mintTo(connection, venue, usdcMint, ata.address, venue, 500 * USDC);
    }

    eventPda = pda([
      Buffer.from("event"),
      venue.publicKey.toBuffer(),
      eventId.toArrayLike(Buffer, "le", 8),
    ]);
  });

  it("creates an event", async () => {
    await program.methods
      .createEvent(eventId, "Basement Show #1", new BN(FACE_VALUE), 3)
      .accountsPartial({
        venue: venue.publicKey,
        artist: artist.publicKey,
        usdcMint,
        event: eventPda,
      })
      .rpc();

    const event = await program.account.event.fetch(eventPda);
    assert.equal(event.faceValue.toNumber(), FACE_VALUE);
    assert.ok(event.artist.equals(artist.publicKey));
    assert.equal(event.minted, 0);
  });

  it("sells a 1-supply hooked ticket at face value", async () => {
    ticketMint = await mintTicket(fanA);

    const mint = await getMint(
      connection,
      ticketMint.publicKey,
      "confirmed",
      TOKEN_2022_PROGRAM_ID
    );
    assert.equal(Number(mint.supply), 1);
    assert.isNull(mint.mintAuthority);
    assert.equal(await ticketBalance(ticketMint.publicKey, fanA.publicKey), 1);
    assert.equal(await usdcBalance(venue.publicKey), FACE_VALUE);
    assert.equal(await usdcBalance(fanA.publicKey), 450 * USDC);
  });

  it("blocks direct wallet-to-wallet transfers", async () => {
    await expectFailure(
      () => directTransfer(fanA, ticketMint.publicKey, scalperBuddy.publicKey),
      "TransferNotThroughEscrow"
    );
    assert.equal(await ticketBalance(ticketMint.publicKey, fanA.publicKey), 1);
  });

  it("blocks transfers to an external marketplace escrow", async () => {
    const externalEscrow = PublicKey.findProgramAddressSync(
      [Buffer.from("escrow"), ticketMint.publicKey.toBuffer()],
      Keypair.generate().publicKey
    )[0];
    await expectFailure(
      () => directTransfer(fanA, ticketMint.publicKey, externalEscrow),
      "TransferNotThroughEscrow"
    );
  });

  it("rejects spoofed direct calls to the transfer hook", async () => {
    await sendAndConfirmTransaction(
      connection,
      new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(
          scalperBuddy.publicKey,
          ticketAta(ticketMint.publicKey, scalperBuddy.publicKey),
          scalperBuddy.publicKey,
          ticketMint.publicKey,
          TOKEN_2022_PROGRAM_ID
        )
      ),
      [scalperBuddy]
    );
    await expectFailure(
      () =>
        hookProgram.methods
          .transferHook(new BN(1))
          .accountsPartial({
            sourceToken: ticketAta(ticketMint.publicKey, fanA.publicKey),
            mint: ticketMint.publicKey,
            destinationToken: ticketAta(
              ticketMint.publicKey,
              scalperBuddy.publicKey
            ),
            owner: fanA.publicKey,
            extraAccountMetaList: extraMetasPda(ticketMint.publicKey),
          })
          .rpc(),
      "IsNotCurrentlyTransferring"
    );
  });

  it("blocks deposits into the escrow vault without a listing", async () => {
    const mint = ticketMint.publicKey;
    const deposit = async () =>
      sendAndConfirmTransaction(
        connection,
        new Transaction().add(
          createAssociatedTokenAccountIdempotentInstruction(
            fanA.publicKey,
            escrowVault(mint),
            escrowAuthority(mint),
            mint,
            TOKEN_2022_PROGRAM_ID
          ),
          await createTransferCheckedWithTransferHookInstruction(
            connection,
            ticketAta(mint, fanA.publicKey),
            mint,
            escrowVault(mint),
            fanA.publicKey,
            BigInt(1),
            0,
            [],
            "confirmed",
            TOKEN_2022_PROGRAM_ID
          )
        ),
        [fanA]
      );
    await expectFailure(deposit, "DepositWithoutListing");
    assert.equal(await ticketBalance(mint, fanA.publicKey), 1);
  });

  it("rejects listings above 110% of face value", async () => {
    await expectFailure(
      () => listTicket(fanA, ticketMint.publicKey, FACE_VALUE * 4),
      "PriceExceedsResaleCap"
    );
    await expectFailure(
      () => listTicket(fanA, ticketMint.publicKey, 55 * USDC + 1),
      "PriceExceedsResaleCap"
    );
  });

  it("escrows a ticket listed at the cap", async () => {
    await listTicket(fanA, ticketMint.publicKey, 55 * USDC);

    const listing = await program.account.listing.fetch(
      pda([Buffer.from("listing"), ticketMint.publicKey.toBuffer()])
    );
    assert.equal(listing.price.toNumber(), 55 * USDC);
    assert.ok(listing.seller.equals(fanA.publicKey));
    const vault = await getAccount(
      connection,
      escrowVault(ticketMint.publicKey),
      "confirmed",
      TOKEN_2022_PROGRAM_ID
    );
    assert.equal(Number(vault.amount), 1);
    assert.equal(await ticketBalance(ticketMint.publicKey, fanA.publicKey), 0);
  });

  it("settles a resale with a 50/50 artist markup split", async () => {
    const mint = ticketMint.publicKey;
    const sellerBefore = await usdcBalance(fanA.publicKey);
    const buyerBefore = await usdcBalance(fanB.publicKey);

    const buy = (maxPrice: number) =>
      program.methods
        .buyTicket(new BN(maxPrice))
        .accountsPartial({
          buyer: fanB.publicKey,
          seller: fanA.publicKey,
          event: eventPda,
          ticket: pda([Buffer.from("ticket"), mint.toBuffer()]),
          listing: pda([Buffer.from("listing"), mint.toBuffer()]),
          artist: artist.publicKey,
          usdcMint,
          buyerUsdc: usdcAta(fanB.publicKey),
          sellerUsdc: usdcAta(fanA.publicKey),
          artistUsdc: usdcAta(artist.publicKey),
          ticketMint: mint,
          escrowAuthority: escrowAuthority(mint),
          escrowVault: escrowVault(mint),
          buyerTicket: ticketAta(mint, fanB.publicKey),
          extraAccountMetaList: extraMetasPda(mint),
          hookProgram: hookProgram.programId,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          usdcTokenProgram: TOKEN_PROGRAM_ID,
        })
        .preInstructions([computeBudget])
        .signers([fanB])
        .rpc();

    await expectFailure(() => buy(55 * USDC - 1), "PriceAboveMaximum");
    await buy(55 * USDC);

    assert.equal(await usdcBalance(fanB.publicKey), buyerBefore - 55 * USDC);
    assert.equal(await usdcBalance(fanA.publicKey), sellerBefore + 52.5 * USDC);
    assert.equal(await usdcBalance(artist.publicKey), 2.5 * USDC);
    assert.equal(await ticketBalance(mint, fanB.publicKey), 1);
    assert.isNull(
      await program.account.listing.fetchNullable(
        pda([Buffer.from("listing"), mint.toBuffer()])
      )
    );
    assert.isNull(await connection.getAccountInfo(escrowVault(mint)));
  });

  it("lets a seller cancel a listing and reclaim the ticket", async () => {
    const mint = ticketMint.publicKey;
    await listTicket(fanB, mint, FACE_VALUE);
    assert.equal(await ticketBalance(mint, fanB.publicKey), 0);

    await expectFailure(
      () =>
        program.methods
          .cancelListing()
          .accountsPartial({
            seller: fanA.publicKey,
            listing: pda([Buffer.from("listing"), mint.toBuffer()]),
            ticketMint: mint,
            sellerTicket: ticketAta(mint, fanA.publicKey),
            escrowAuthority: escrowAuthority(mint),
            escrowVault: escrowVault(mint),
            extraAccountMetaList: extraMetasPda(mint),
            hookProgram: hookProgram.programId,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([fanA])
          .rpc(),
      "ConstraintHasOne"
    );

    const nonAta = await createAccount(
      connection,
      fanB,
      mint,
      fanB.publicKey,
      Keypair.generate(),
      { commitment: "confirmed" },
      TOKEN_2022_PROGRAM_ID
    );
    await expectFailure(
      () =>
        program.methods
          .cancelListing()
          .accountsPartial({
            seller: fanB.publicKey,
            listing: pda([Buffer.from("listing"), mint.toBuffer()]),
            ticketMint: mint,
            sellerTicket: nonAta,
            escrowAuthority: escrowAuthority(mint),
            escrowVault: escrowVault(mint),
            extraAccountMetaList: extraMetasPda(mint),
            hookProgram: hookProgram.programId,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
          })
          .signers([fanB])
          .rpc(),
      "AccountNotAssociatedTokenAccount"
    );

    await program.methods
      .cancelListing()
      .accountsPartial({
        seller: fanB.publicKey,
        listing: pda([Buffer.from("listing"), mint.toBuffer()]),
        ticketMint: mint,
        sellerTicket: ticketAta(mint, fanB.publicKey),
        escrowAuthority: escrowAuthority(mint),
        escrowVault: escrowVault(mint),
        extraAccountMetaList: extraMetasPda(mint),
        hookProgram: hookProgram.programId,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .preInstructions([computeBudget])
      .signers([fanB])
      .rpc();

    assert.equal(await ticketBalance(mint, fanB.publicKey), 1);
    assert.isNull(await connection.getAccountInfo(escrowVault(mint)));
  });

  it("still blocks P2P transfers after a resale", async () => {
    await expectFailure(
      () => directTransfer(fanB, ticketMint.publicKey, scalperBuddy.publicKey),
      "TransferNotThroughEscrow"
    );
  });

  it("enforces the event's max supply", async () => {
    await mintTicket(fanA);
    await mintTicket(fanB);
    await expectFailure(() => mintTicket(fanA), "SoldOut");
    const event = await program.account.event.fetch(eventPda);
    assert.equal(event.minted, 3);
  });
});
