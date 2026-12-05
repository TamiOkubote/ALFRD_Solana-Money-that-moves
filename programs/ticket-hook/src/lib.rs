//! Transfer Hook gatekeeper for Anti-Scalp Tickets.
//!
//! Token-2022 invokes `transfer_hook` on every transfer of a ticket mint. The hook
//! only allows transfers that enter or leave the mint's canonical escrow vault
//! (the Token-2022 ATA owned by the escrow program PDA `["escrow", mint]`), which
//! forces every secondary sale through the capped resale escrow. Deposits into
//! the vault additionally require the escrow program's listing PDA to exist, so a
//! ticket can only enter escrow as part of `list_ticket` and never gets stranded.
//!
//! The hook lives in its own program because the escrow program itself moves
//! tickets via CPI into Token-2022, and the Solana runtime forbids indirect
//! re-entrancy (escrow -> Token-2022 -> escrow).

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::get_associated_token_address_with_program_id,
    token_2022::spl_token_2022::{
        extension::{
            transfer_hook::TransferHookAccount, BaseStateWithExtensions, StateWithExtensions,
        },
        state::Account as Token2022Account,
    },
    token_interface::{Mint, TokenAccount},
};
use spl_discriminator::SplDiscriminate;
use spl_tlv_account_resolution::{
    account::ExtraAccountMeta, seeds::Seed, state::ExtraAccountMetaList,
};
use spl_transfer_hook_interface::instruction::ExecuteInstruction;

declare_id!("9j86dxPZnLhA6vpDtb9or6ZDuAGa9nZmLrLYuU1P269W");

/// Program ID of the capped resale escrow (`anti_scalp_tickets`).
pub const ESCROW_PROGRAM_ID: Pubkey = pubkey!("319EoWmpQ6ErZgP4EPzY4773edZzxC7p1zYVTxQwPRH9");

pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = b"extra-account-metas";
pub const ESCROW_SEED: &[u8] = b"escrow";
pub const LISTING_SEED: &[u8] = b"listing";

/// Account index of the escrow program in the `Execute` instruction (first extra account).
const ESCROW_PROGRAM_INDEX: u8 = 5;
/// Account index of the mint in the `Execute` instruction.
const MINT_INDEX: u8 = 1;
const EXTRA_ACCOUNT_COUNT: usize = 2;

#[program]
pub mod ticket_hook {
    use super::*;

    /// Creates the `ExtraAccountMetaList` PDA Token-2022 reads before invoking the hook.
    /// Extra accounts: the escrow program and its listing PDA `["listing", mint]`.
    pub fn initialize_extra_account_meta_list(
        ctx: Context<InitializeExtraAccountMetaList>,
    ) -> Result<()> {
        let metas = vec![
            ExtraAccountMeta::new_with_pubkey(&ESCROW_PROGRAM_ID, false, false)?,
            ExtraAccountMeta::new_external_pda_with_seeds(
                ESCROW_PROGRAM_INDEX,
                &[
                    Seed::Literal {
                        bytes: LISTING_SEED.to_vec(),
                    },
                    Seed::AccountKey { index: MINT_INDEX },
                ],
                false,
                false,
            )?,
        ];
        let mut data = ctx.accounts.extra_account_meta_list.try_borrow_mut_data()?;
        ExtraAccountMetaList::init::<ExecuteInstruction>(&mut data, &metas)?;
        Ok(())
    }

    #[instruction(discriminator = ExecuteInstruction::SPL_DISCRIMINATOR_SLICE)]
    pub fn transfer_hook(ctx: Context<TransferHook>, _amount: u64) -> Result<()> {
        assert_is_transferring(&ctx.accounts.source_token.to_account_info())?;

        let vault = escrow_vault_address(&ctx.accounts.mint.key());
        if ctx.accounts.source_token.key() == vault {
            return Ok(());
        }
        require!(
            ctx.accounts.destination_token.key() == vault,
            HookError::TransferNotThroughEscrow
        );
        let listing = &ctx.accounts.listing;
        require!(
            listing.owner == &ESCROW_PROGRAM_ID && !listing.data_is_empty(),
            HookError::DepositWithoutListing
        );
        Ok(())
    }
}

/// PDA of the escrow program that owns the vault for `mint`.
pub fn escrow_authority_address(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[ESCROW_SEED, mint.as_ref()], &ESCROW_PROGRAM_ID).0
}

/// Canonical escrow vault: the Token-2022 ATA of the escrow authority PDA.
pub fn escrow_vault_address(mint: &Pubkey) -> Pubkey {
    get_associated_token_address_with_program_id(
        &escrow_authority_address(mint),
        mint,
        &anchor_spl::token_2022::ID,
    )
}

/// Rejects calls made outside a real Token-2022 transfer: Token-2022 sets the
/// `transferring` flag on the source account only for the duration of the CPI.
fn assert_is_transferring(source: &AccountInfo) -> Result<()> {
    let data = source.try_borrow_data()?;
    let account = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    let extension = account.get_extension::<TransferHookAccount>()?;
    require!(
        bool::from(extension.transferring),
        HookError::IsNotCurrentlyTransferring
    );
    Ok(())
}

#[derive(Accounts)]
pub struct InitializeExtraAccountMetaList<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// CHECK: Initialized as a TLV `ExtraAccountMetaList`; address is fixed by seeds.
    #[account(
        init,
        payer = payer,
        space = ExtraAccountMetaList::size_of(EXTRA_ACCOUNT_COUNT)?,
        seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,

    pub mint: InterfaceAccount<'info, Mint>,

    pub system_program: Program<'info, System>,
}

/// Account order is fixed by the SPL transfer hook interface.
#[derive(Accounts)]
pub struct TransferHook<'info> {
    #[account(token::mint = mint)]
    pub source_token: InterfaceAccount<'info, TokenAccount>,

    pub mint: InterfaceAccount<'info, Mint>,

    #[account(token::mint = mint)]
    pub destination_token: InterfaceAccount<'info, TokenAccount>,

    /// CHECK: Source owner or delegate; not used by the hook.
    pub owner: UncheckedAccount<'info>,

    /// CHECK: Validated by seeds.
    #[account(seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()], bump)]
    pub extra_account_meta_list: UncheckedAccount<'info>,

    /// CHECK: Fixed address; only used to derive the listing PDA.
    #[account(address = ESCROW_PROGRAM_ID)]
    pub escrow_program: UncheckedAccount<'info>,

    /// CHECK: Escrow listing PDA for `mint`; ownership is checked in the handler.
    #[account(seeds = [LISTING_SEED, mint.key().as_ref()], bump, seeds::program = ESCROW_PROGRAM_ID)]
    pub listing: UncheckedAccount<'info>,
}

#[error_code]
pub enum HookError {
    #[msg("Ticket transfers must go through the resale escrow vault")]
    TransferNotThroughEscrow,
    #[msg("The transfer hook was invoked outside of a token transfer")]
    IsNotCurrentlyTransferring,
    #[msg("Tickets can only enter escrow through list_ticket")]
    DepositWithoutListing,
}
