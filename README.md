# Anti-Scalp Tickets

**Programmable ticket resale caps and artist markup splits on Solana using Token-2022 Transfer Hooks.**

Built for independent and grassroots live music venues, this protocol eliminates ticket scalping at the token layer. Every ticket is minted as a 1-supply Token-2022 asset bound to an on-chain **Transfer Hook** that blocks direct peer-to-peer and third-party marketplace transfers, forcing all secondary sales through an **Escrow Program** that caps resale prices at **110% of face value** and routes **50% of any markup directly to the opening artist**.

---

## Devnet Deployment

| Component | Address / Link |
| :--- | :--- |
| **Network** | Solana Devnet |
| **Program ID** | `<YOUR_DEPLOYED_PROGRAM_ID>` |
| **Token-2022 Program** | `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` |
| **Solana Explorer** | `https://explorer.solana.com/address/<YOUR_DEPLOYED_PROGRAM_ID>?cluster=devnet` |

---

## How the Anti-Scalp Mechanism Works

Because Token-2022 Transfer Hooks execute with read-only ticket accounts and cannot natively inspect parallel USDC payment instructions, responsibility is split across two cooperating layers inside a single Anchor program:

1. **The Lock — Transfer Hook Gatekeeper (`transfer_hook`)**
   * Token-2022 automatically invokes `transfer_hook` via Cross-Program Invocation (CPI) on every attempted transfer of the ticket mint.
   * The hook checks that the source account is actively transferring (`transferring == true`) and derives the ticket mint's deterministic **Escrow Vault PDA** (`seeds = ["escrow", mint]`).
   * If neither the `source` nor the `destination` matches the Escrow Vault PDA, the hook throws an error and the Solana runtime aborts the entire transaction—blocking OTC Venmo scalping and external NFT marketplaces.

2. **The Key — Capped Resale Escrow (`list_ticket` & `buy_ticket`)**
   * Fans who can no longer attend list their ticket through `list_ticket`, which asserts `listing_price <= face_value * 110 / 100` before moving the ticket into the Escrow Vault PDA.
   * When a buyer calls `buy_ticket`, the program atomically executes three transfers in one transaction:
     * **Face Value (100%):** Sent in USDC from the buyer to the original seller.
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

| Instruction | Signer | Description |
| :--- | :--- | :--- |
| `initialize_extra_account_meta_list` | Venue / Mint Authority | Initializes the `ExtraAccountMetaList` PDA required by Token-2022 for the ticket mint. |
| `transfer_hook` | Token-2022 Runtime (CPI) | Validates that every ticket movement enters or exits the mint's authorized Escrow Vault PDA. |
| `list_ticket` | Ticket Holder (Seller) | Enforces the `<= 110%` face-value cap, records listing state, and escrows the ticket. |
| `buy_ticket` | Secondary Buyer | Settles USDC payments (face value + 50/50 artist markup split) and releases the ticket. |

---

## Repository Structure

```text
anti-scalp-tickets/
├── app/                           # React + Vite + TypeScript frontend
│   ├── src/
│   │   ├── idl/                   # Generated Anchor IDL & TypeScript types
│   │   ├── components/            # Wallet connection & live demo actions
│   │   └── App.tsx
│   └── package.json
├── keys/                          # Git-ignored local Devnet deployer keypairs
├── programs/
│   └── anti-scalp-tickets/
│       ├── Cargo.toml
│       └── src/
│           └── lib.rs             # Combined Transfer Hook & Capped Resale Escrow
├── tests/
│   └── anti-scalp-tickets.ts      # Integration tests (P2P block & capped resale)
├── Anchor.toml                    # Cluster configuration & Program ID
├── Cargo.toml
└── package.json