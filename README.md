# Anti-Scalp Tickets

**Programmable ticket resale caps and artist markup splits on Solana using Token-2022 Transfer Hooks.**

Built for independent and grassroots live music venues, this protocol eliminates ticket scalping at the token layer. Every ticket is minted as a 1-supply Token-2022 asset bound to an on-chain **Transfer Hook** that blocks direct peer-to-peer and third-party marketplace transfers, forcing all secondary sales through an **Escrow Program** that caps resale prices at **110% of face value** and routes **50% of any markup directly to the opening artist**.

---

## Demo

[![Guided demo: the camera zooms into each feature with labels and subtitles](docs/simulation-demo.gif)](docs/simulation-demo.mp4)

**[Watch the full guided demo (MP4, 1:49)](docs/simulation-demo.mp4)**: a walkthrough of the app's Simulation mode replaying all 23 protocol actions. The camera zooms into each panel as it is described, with labelled callouts and subtitles. It covers primary sales, capped resales with the 50/50 artist markup split, and every blocked scalping attempt (direct transfers, outside marketplaces, spoofed hook calls, over-cap listings). Open it locally at `http://localhost:5173/#sim`; no wallet or validator is needed.

---

## Devnet Deployment

| Component | Address / Link |
| :--- | :--- |
| **Network** | Solana Devnet |
| **Escrow Program ID** (`anti_scalp_tickets`) | `319EoWmpQ6ErZgP4EPzY4773edZzxC7p1zYVTxQwPRH9` |
| **Transfer Hook Program ID** (`ticket_hook`) | `9j86dxPZnLhA6vpDtb9or6ZDuAGa9nZmLrLYuU1P269W` |
| **Token-2022 Program** | `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` |
| **Solana Explorer** | `https://explorer.solana.com/address/319EoWmpQ6ErZgP4EPzY4773edZzxC7p1zYVTxQwPRH9?cluster=devnet` |

> Program IDs are declared in source; deploy with the matching keypairs (see [Deploying to Devnet](#deploying-to-devnet)).

---

## How the Anti-Scalp Mechanism Works

Because Token-2022 Transfer Hooks execute with read-only ticket accounts and cannot natively inspect parallel USDC payment instructions, responsibility is split across two cooperating Anchor programs:

* `ticket_hook` — the Transfer Hook gatekeeper.
* `anti_scalp_tickets` — the primary sale and capped resale escrow.

They are separate programs because the escrow moves tickets by CPI into Token-2022, which then CPIs into the hook. The Solana runtime rejects indirect re-entrancy (`escrow -> Token-2022 -> escrow`), so the hook cannot live in the escrow program.

1. **The Lock — Transfer Hook Gatekeeper (`transfer_hook`)**
   * Token-2022 automatically invokes `transfer_hook` via Cross-Program Invocation (CPI) on every attempted transfer of the ticket mint.
   * The hook checks that the source account is actively transferring (`transferring == true`) and derives the ticket mint's deterministic **Escrow Vault**: the Token-2022 associated token account owned by the escrow program PDA `seeds = ["escrow", mint]`.
   * If neither the `source` nor the `destination` matches the Escrow Vault, the hook throws an error and the Solana runtime aborts the entire transaction—blocking OTC Venmo scalping and external NFT marketplaces.

2. **The Key — Capped Resale Escrow (`list_ticket` & `buy_ticket`)**
   * Fans who can no longer attend list their ticket through `list_ticket`, which asserts `listing_price <= face_value * 110 / 100` before moving the ticket into the Escrow Vault PDA.
   * When a buyer calls `buy_ticket`, the program atomically executes three transfers in one transaction:
     * **Face Value (100%):** Sent in USDC from the buyer to the original seller (a listing below face value pays the seller the full price).
     * **Resale Markup Split (50% / 50%):** Any price above face value (up to the 10% cap) is split equally between the seller and the opening band's wallet.
     * **Ticket Delivery:** The Escrow PDA signs the outbound transfer to deliver the ticket to the buyer's wallet.

### Attack Vectors & On-Chain Defenses

| Vector | Attack Attempt | Protocol Defense |
| :--- | :--- | :--- |
| **Direct P2P Transfer** | Scalper sells ticket off-chain and transfers wallet-to-wallet | Rejected by `transfer_hook` (neither account is the Escrow PDA) |
| **External Marketplace** | Scalper lists ticket on an unrestricted NFT DEX | Rejected by `transfer_hook` (external escrow PDAs are not allowlisted) |
| **Overpriced Listing** | Scalper attempts to list a $50 ticket for $200 | Rejected by `list_ticket` (`PriceExceedsResaleCap` constraint) |
| **Spoofed Hook Call** | Attacker invokes `transfer_hook` directly outside a transfer | Rejected by `transfer_hook` (`transferring` flag check on source account) |

---

## Program Instructions

| Program | Instruction | Signer | Description |
| :--- | :--- | :--- | :--- |
| `ticket_hook` | `initialize_extra_account_meta_list` | Payer (CPI from `mint_ticket`) | Initializes the `ExtraAccountMetaList` PDA required by Token-2022 for the ticket mint. |
| `ticket_hook` | `transfer_hook` | Token-2022 Runtime (CPI) | Validates that every ticket movement enters or exits the mint's Escrow Vault; deposits also require an open listing. |
| `anti_scalp_tickets` | `create_event` | Venue | Creates an event with face value, max supply, payment mint (USDC) and opening artist wallet. |
| `anti_scalp_tickets` | `mint_ticket` | Fan (Primary Buyer) | Charges face value to the venue, mints a 1-supply Token-2022 ticket with the transfer hook, revokes the mint authority, and initializes the hook's meta list. |
| `anti_scalp_tickets` | `list_ticket` | Ticket Holder (Seller) | Enforces the `<= 110%` face-value cap, records listing state, and escrows the ticket. |
| `anti_scalp_tickets` | `cancel_listing` | Seller | Closes the listing and vault (refunding rent) and returns the ticket to the seller's ATA. |
| `anti_scalp_tickets` | `buy_ticket` | Secondary Buyer | Settles USDC payments (face value + 50/50 artist markup split) up to the buyer's `max_price`, releases the ticket and closes the vault. |

---

## Repository Structure

```text
anti-scalp-tickets/
├── app/                           # React + Vite + TypeScript frontend
│   ├── src/
│   │   ├── idl/                   # Generated Anchor IDLs & TypeScript types
│   │   ├── components/            # USDC setup, event creation, ticket actions, activity log
│   │   ├── lib/                   # PDAs, transaction builders, config
│   │   └── App.tsx
│   └── package.json
├── keys/                          # Git-ignored local Devnet deployer keypairs
├── programs/
│   ├── anti-scalp-tickets/        # Primary sale + capped resale escrow
│   │   └── src/lib.rs
│   └── ticket-hook/               # Token-2022 Transfer Hook gatekeeper
│       └── src/lib.rs
├── tests/
│   └── anti-scalp-tickets.ts      # Integration tests (P2P block & capped resale)
├── Anchor.toml                    # Cluster configuration & Program IDs
├── Cargo.toml
└── package.json
```

---

## Getting Started

### Prerequisites

| Tool | Version |
| :--- | :--- |
| Rust | stable |
| Solana CLI (Agave) | 2.3.13 |
| Anchor CLI | 0.32.1 |
| Node.js / Yarn | 22 / 1.x |

`Cargo.lock` is pinned so every dependency builds with the Rust 1.84 toolchain shipped in Solana platform-tools; `.cargo/config.toml` keeps `cargo update` MSRV-aware.

### Build & Test

```bash
yarn install
anchor build          # builds both programs and generates IDLs
anchor test           # spins up a local validator and runs tests/anti-scalp-tickets.ts
cargo test -p anti-scalp-tickets --lib   # unit tests for the cap and split math
```

The integration suite covers primary sale, P2P and external-marketplace transfer rejection, spoofed hook calls, over-cap listings, resale settlement (seller 52.5 / artist 2.5 USDC on a 55 USDC resale of a 50 USDC ticket), listing cancellation, and max supply.

### Frontend

```bash
yarn sync-idl         # copy target/idl + target/types into app/src/idl after anchor build
cd app
cp .env.example .env  # set VITE_RPC_URL (devnet by default, http://127.0.0.1:8899 for localnet)
npm install
npm run dev
```

The demo app lets you create a demo USDC mint, create an event, buy primary tickets, list (try over the cap), cancel, buy resales, and attempt a direct P2P transfer to watch the hook reject it.

### Deploying to Devnet

```bash
solana config set --url devnet
anchor build
anchor deploy --provider.cluster devnet
```

Deploying at the program IDs above requires their keypairs in `target/deploy/`. To deploy under new IDs, run `anchor keys sync`, then update `ESCROW_PROGRAM_ID` in `programs/ticket-hook/src/lib.rs` to the new escrow ID and rebuild.
