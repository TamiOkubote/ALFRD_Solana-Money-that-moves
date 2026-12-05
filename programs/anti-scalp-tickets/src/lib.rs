//! Anti-Scalp Tickets: capped resale escrow.
//!
//! Every ticket is a 1-supply Token-2022 mint whose Transfer Hook (`ticket_hook`)
//! rejects any movement that does not enter or leave the mint's escrow vault.
//! This program is the only way to move a ticket between fans:
//!
//! * `create_event` / `mint_ticket` - primary sale at face value (USDC) to the venue.
//! * `list_ticket` - escrows a ticket at a price capped at 110% of face value.
//! * `cancel_listing` - returns an unsold ticket to its seller.
//! * `buy_ticket` - pays the seller face value + 50% of the markup, pays the
//!   opening artist the other 50%, and releases the ticket to the buyer.

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::{
        spl_token_2022::{
            self,
            extension::{
                transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions,
            },
        },
        Token2022,
    },
    token_interface::{
        self, CloseAccount, Mint, MintTo, SetAuthority, TokenAccount, TokenInterface,
        TransferChecked,
    },
};
use ticket_hook::program::TicketHook;

declare_id!("319EoWmpQ6ErZgP4EPzY4773edZzxC7p1zYVTxQwPRH9");

pub const EVENT_SEED: &[u8] = b"event";
pub const TICKET_SEED: &[u8] = b"ticket";
pub const LISTING_SEED: &[u8] = b"listing";
pub const ESCROW_SEED: &[u8] = ticket_hook::ESCROW_SEED;
pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = ticket_hook::EXTRA_ACCOUNT_METAS_SEED;

/// Maximum resale price as a percentage of face value.
pub const RESALE_CAP_PERCENT: u64 = 110;
/// Share of the markup (price above face value) routed to the opening artist.
pub const ARTIST_MARKUP_SHARE_PERCENT: u64 = 50;
pub const MAX_EVENT_NAME_LEN: usize = 64;

#[program]
pub mod anti_scalp_tickets {
    use super::*;

    pub fn create_event(
        ctx: Context<CreateEvent>,
        event_id: u64,
        name: String,
        face_value: u64,
        max_supply: u32,
    ) -> Result<()> {
        require!(face_value > 0, TicketError::InvalidFaceValue);
        require!(max_supply > 0, TicketError::InvalidMaxSupply);
        require!(name.len() <= MAX_EVENT_NAME_LEN, TicketError::NameTooLong);
        assert_no_transfer_fee(&ctx.accounts.usdc_mint.to_account_info())?;

        ctx.accounts.event.set_inner(Event {
            venue: ctx.accounts.venue.key(),
            artist: ctx.accounts.artist.key(),
            usdc_mint: ctx.accounts.usdc_mint.key(),
            event_id,
            face_value,
            max_supply,
            minted: 0,
            bump: ctx.bumps.event,
            name,
        });
        Ok(())
    }

    /// Primary sale: the buyer pays face value to the venue and receives a freshly
    /// minted 1-supply ticket whose mint authority is then revoked.
    pub fn mint_ticket(ctx: Context<MintTicket>) -> Result<()> {
        let event = &ctx.accounts.event;
        require!(event.minted < event.max_supply, TicketError::SoldOut);

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.usdc_token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.buyer_usdc.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.venue_usdc.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            event.face_value,
            ctx.accounts.usdc_mint.decimals,
        )?;

        let event_id = event.event_id.to_le_bytes();
        let seeds: &[&[u8]] = &[EVENT_SEED, event.venue.as_ref(), &event_id, &[event.bump]];
        let signer = &[seeds];

        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.ticket_mint.to_account_info(),
                    to: ctx.accounts.buyer_ticket.to_account_info(),
                    authority: ctx.accounts.event.to_account_info(),
                },
                signer,
            ),
            1,
        )?;

        token_interface::set_authority(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SetAuthority {
                    current_authority: ctx.accounts.event.to_account_info(),
                    account_or_mint: ctx.accounts.ticket_mint.to_account_info(),
                },
                signer,
            ),
            spl_token_2022::instruction::AuthorityType::MintTokens,
            None,
        )?;

        ticket_hook::cpi::initialize_extra_account_meta_list(CpiContext::new(
            ctx.accounts.hook_program.to_account_info(),
            ticket_hook::cpi::accounts::InitializeExtraAccountMetaList {
                payer: ctx.accounts.buyer.to_account_info(),
                extra_account_meta_list: ctx.accounts.extra_account_meta_list.to_account_info(),
                mint: ctx.accounts.ticket_mint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
            },
        ))?;

        let event = &mut ctx.accounts.event;
        let serial = event.minted;
        event.minted += 1;

        ctx.accounts.ticket.set_inner(Ticket {
            event: event.key(),
            mint: ctx.accounts.ticket_mint.key(),
            serial,
            bump: ctx.bumps.ticket,
        });
        Ok(())
    }

    pub fn list_ticket(ctx: Context<ListTicket>, price: u64) -> Result<()> {
        require!(price > 0, TicketError::InvalidPrice);
        require!(
            price <= max_resale_price(ctx.accounts.event.face_value)?,
            TicketError::PriceExceedsResaleCap
        );

        move_ticket(
            &ctx.accounts.token_program,
            &ctx.accounts.seller_ticket,
            &ctx.accounts.ticket_mint,
            &ctx.accounts.escrow_vault,
            &ctx.accounts.seller.to_account_info(),
            &ctx.accounts.listing.to_account_info(),
            &ctx.accounts.escrow_program,
            &ctx.accounts.extra_account_meta_list,
            &ctx.accounts.hook_program,
            &[],
        )?;

        ctx.accounts.listing.set_inner(Listing {
            seller: ctx.accounts.seller.key(),
            mint: ctx.accounts.ticket_mint.key(),
            price,
            bump: ctx.bumps.listing,
        });
        Ok(())
    }

    pub fn cancel_listing(ctx: Context<CancelListing>) -> Result<()> {
        let mint = ctx.accounts.ticket_mint.key();
        let seeds: &[&[u8]] = &[ESCROW_SEED, mint.as_ref(), &[ctx.bumps.escrow_authority]];

        move_ticket(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow_vault,
            &ctx.accounts.ticket_mint,
            &ctx.accounts.seller_ticket,
            &ctx.accounts.escrow_authority.to_account_info(),
            &ctx.accounts.listing.to_account_info(),
            &ctx.accounts.escrow_program,
            &ctx.accounts.extra_account_meta_list,
            &ctx.accounts.hook_program,
            &[seeds],
        )?;
        close_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow_vault,
            &ctx.accounts.seller.to_account_info(),
            &ctx.accounts.escrow_authority.to_account_info(),
            &[seeds],
        )
    }

    /// `max_price` protects the buyer if the listing is cancelled and relisted
    /// at a higher price before their transaction lands.
    pub fn buy_ticket(ctx: Context<BuyTicket>, max_price: u64) -> Result<()> {
        let price = ctx.accounts.listing.price;
        require!(price <= max_price, TicketError::PriceAboveMaximum);
        let (seller_amount, artist_amount) = split_payment(price, ctx.accounts.event.face_value)?;
        let decimals = ctx.accounts.usdc_mint.decimals;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.usdc_token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.buyer_usdc.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.seller_usdc.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            seller_amount,
            decimals,
        )?;

        if artist_amount > 0 {
            token_interface::transfer_checked(
                CpiContext::new(
                    ctx.accounts.usdc_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.buyer_usdc.to_account_info(),
                        mint: ctx.accounts.usdc_mint.to_account_info(),
                        to: ctx.accounts.artist_usdc.to_account_info(),
                        authority: ctx.accounts.buyer.to_account_info(),
                    },
                ),
                artist_amount,
                decimals,
            )?;
        }

        let mint = ctx.accounts.ticket_mint.key();
        let seeds: &[&[u8]] = &[ESCROW_SEED, mint.as_ref(), &[ctx.bumps.escrow_authority]];
        move_ticket(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow_vault,
            &ctx.accounts.ticket_mint,
            &ctx.accounts.buyer_ticket,
            &ctx.accounts.escrow_authority.to_account_info(),
            &ctx.accounts.listing.to_account_info(),
            &ctx.accounts.escrow_program,
            &ctx.accounts.extra_account_meta_list,
            &ctx.accounts.hook_program,
            &[seeds],
        )?;
        close_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow_vault,
            &ctx.accounts.seller.to_account_info(),
            &ctx.accounts.escrow_authority.to_account_info(),
            &[seeds],
        )?;

        emit!(TicketSold {
            mint,
            seller: ctx.accounts.seller.key(),
            buyer: ctx.accounts.buyer.key(),
            price,
            seller_amount,
            artist_amount,
        });
        Ok(())
    }
}

pub fn max_resale_price(face_value: u64) -> Result<u64> {
    let cap = (face_value as u128) * (RESALE_CAP_PERCENT as u128) / 100;
    u64::try_from(cap).map_err(|_| error!(TicketError::MathOverflow))
}

/// Returns `(seller_amount, artist_amount)` for a resale at `price`.
pub fn split_payment(price: u64, face_value: u64) -> Result<(u64, u64)> {
    let markup = price.saturating_sub(face_value);
    let artist_amount = markup * ARTIST_MARKUP_SHARE_PERCENT / 100;
    let seller_amount = price
        .checked_sub(artist_amount)
        .ok_or(TicketError::MathOverflow)?;
    Ok((seller_amount, artist_amount))
}

/// Rejects payment mints whose transfer fee would shortchange the venue, seller or artist.
fn assert_no_transfer_fee(mint: &AccountInfo) -> Result<()> {
    if mint.owner != &spl_token_2022::ID {
        return Ok(());
    }
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<spl_token_2022::state::Mint>::unpack(&data)?;
    require!(
        state.get_extension::<TransferFeeConfig>().is_err(),
        TicketError::TransferFeeMintNotSupported
    );
    Ok(())
}

/// Returns the empty escrow vault's rent to the seller who funded it.
fn close_vault<'info>(
    token_program: &Program<'info, Token2022>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    destination: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    token_interface::close_account(CpiContext::new_with_signer(
        token_program.to_account_info(),
        CloseAccount {
            account: vault.to_account_info(),
            destination: destination.clone(),
            authority: authority.clone(),
        },
        signer_seeds,
    ))
}

/// Transfers the single ticket token via Token-2022, forwarding the accounts the
/// transfer hook needs so Token-2022 can invoke it.
#[allow(clippy::too_many_arguments)]
fn move_ticket<'info>(
    token_program: &Program<'info, Token2022>,
    from: &InterfaceAccount<'info, TokenAccount>,
    mint: &InterfaceAccount<'info, Mint>,
    to: &InterfaceAccount<'info, TokenAccount>,
    authority: &AccountInfo<'info>,
    listing: &AccountInfo<'info>,
    escrow_program: &UncheckedAccount<'info>,
    extra_account_meta_list: &UncheckedAccount<'info>,
    hook_program: &Program<'info, TicketHook>,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    spl_token_2022::onchain::invoke_transfer_checked(
        token_program.key,
        from.to_account_info(),
        mint.to_account_info(),
        to.to_account_info(),
        authority.clone(),
        &[
            escrow_program.to_account_info(),
            listing.clone(),
            extra_account_meta_list.to_account_info(),
            hook_program.to_account_info(),
        ],
        1,
        mint.decimals,
        signer_seeds,
    )?;
    Ok(())
}

#[account]
#[derive(InitSpace)]
pub struct Event {
    pub venue: Pubkey,
    /// Opening artist wallet that receives 50% of every resale markup.
    pub artist: Pubkey,
    pub usdc_mint: Pubkey,
    pub event_id: u64,
    /// Face value in USDC base units.
    pub face_value: u64,
    pub max_supply: u32,
    pub minted: u32,
    pub bump: u8,
    #[max_len(MAX_EVENT_NAME_LEN)]
    pub name: String,
}

#[account]
#[derive(InitSpace)]
pub struct Ticket {
    pub event: Pubkey,
    pub mint: Pubkey,
    pub serial: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Listing {
    pub seller: Pubkey,
    pub mint: Pubkey,
    pub price: u64,
    pub bump: u8,
}

#[event]
pub struct TicketSold {
    pub mint: Pubkey,
    pub seller: Pubkey,
    pub buyer: Pubkey,
    pub price: u64,
    pub seller_amount: u64,
    pub artist_amount: u64,
}

#[derive(Accounts)]
#[instruction(event_id: u64)]
pub struct CreateEvent<'info> {
    #[account(mut)]
    pub venue: Signer<'info>,

    /// CHECK: Any wallet may be the opening artist.
    pub artist: UncheckedAccount<'info>,

    pub usdc_mint: InterfaceAccount<'info, Mint>,

    #[account(
        init,
        payer = venue,
        space = 8 + Event::INIT_SPACE,
        seeds = [EVENT_SEED, venue.key().as_ref(), &event_id.to_le_bytes()],
        bump
    )]
    pub event: Account<'info, Event>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MintTicket<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,

    #[account(
        mut,
        seeds = [EVENT_SEED, event.venue.as_ref(), &event.event_id.to_le_bytes()],
        bump = event.bump,
        has_one = venue,
        has_one = usdc_mint,
    )]
    pub event: Box<Account<'info, Event>>,

    /// CHECK: Constrained to `event.venue`.
    pub venue: UncheckedAccount<'info>,

    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        token::mint = usdc_mint,
        token::authority = buyer,
        token::token_program = usdc_token_program,
    )]
    pub buyer_usdc: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = usdc_mint,
        associated_token::authority = venue,
        associated_token::token_program = usdc_token_program,
    )]
    pub venue_usdc: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init,
        payer = buyer,
        mint::decimals = 0,
        mint::authority = event,
        mint::token_program = token_program,
        extensions::transfer_hook::authority = event,
        extensions::transfer_hook::program_id = hook_program,
    )]
    pub ticket_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init,
        payer = buyer,
        associated_token::mint = ticket_mint,
        associated_token::authority = buyer,
        associated_token::token_program = token_program,
    )]
    pub buyer_ticket: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init,
        payer = buyer,
        space = 8 + Ticket::INIT_SPACE,
        seeds = [TICKET_SEED, ticket_mint.key().as_ref()],
        bump
    )]
    pub ticket: Box<Account<'info, Ticket>>,

    /// CHECK: Initialized by the hook program via CPI; address checked by seeds.
    #[account(
        mut,
        seeds = [EXTRA_ACCOUNT_METAS_SEED, ticket_mint.key().as_ref()],
        bump,
        seeds::program = hook_program.key(),
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,

    pub hook_program: Program<'info, TicketHook>,
    pub token_program: Program<'info, Token2022>,
    pub usdc_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ListTicket<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,

    pub event: Box<Account<'info, Event>>,

    #[account(
        seeds = [TICKET_SEED, ticket_mint.key().as_ref()],
        bump = ticket.bump,
        has_one = event,
    )]
    pub ticket: Box<Account<'info, Ticket>>,

    #[account(mint::token_program = token_program)]
    pub ticket_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        token::mint = ticket_mint,
        token::authority = seller,
        token::token_program = token_program,
    )]
    pub seller_ticket: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: PDA that owns the escrow vault.
    #[account(seeds = [ESCROW_SEED, ticket_mint.key().as_ref()], bump)]
    pub escrow_authority: UncheckedAccount<'info>,

    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = ticket_mint,
        associated_token::authority = escrow_authority,
        associated_token::token_program = token_program,
    )]
    pub escrow_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init,
        payer = seller,
        space = 8 + Listing::INIT_SPACE,
        seeds = [LISTING_SEED, ticket_mint.key().as_ref()],
        bump
    )]
    pub listing: Box<Account<'info, Listing>>,

    /// CHECK: Address checked by seeds; read by Token-2022.
    #[account(
        seeds = [EXTRA_ACCOUNT_METAS_SEED, ticket_mint.key().as_ref()],
        bump,
        seeds::program = hook_program.key(),
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,

    /// CHECK: This program; forwarded so the hook can derive the listing PDA.
    #[account(address = crate::ID)]
    pub escrow_program: UncheckedAccount<'info>,

    pub hook_program: Program<'info, TicketHook>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelListing<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,

    #[account(
        mut,
        close = seller,
        seeds = [LISTING_SEED, ticket_mint.key().as_ref()],
        bump = listing.bump,
        has_one = seller,
    )]
    pub listing: Box<Account<'info, Listing>>,

    pub ticket_mint: Box<InterfaceAccount<'info, Mint>>,

    /// Must be the seller's ATA: Token-2022 ATAs have an immutable owner, so the
    /// ticket cannot later be handed off by reassigning the token account.
    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = ticket_mint,
        associated_token::authority = seller,
        associated_token::token_program = token_program,
    )]
    pub seller_ticket: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: PDA that owns the escrow vault.
    #[account(seeds = [ESCROW_SEED, ticket_mint.key().as_ref()], bump)]
    pub escrow_authority: UncheckedAccount<'info>,

    #[account(
        mut,
        associated_token::mint = ticket_mint,
        associated_token::authority = escrow_authority,
        associated_token::token_program = token_program,
    )]
    pub escrow_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: Address checked by seeds; read by Token-2022.
    #[account(
        seeds = [EXTRA_ACCOUNT_METAS_SEED, ticket_mint.key().as_ref()],
        bump,
        seeds::program = hook_program.key(),
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,

    /// CHECK: This program; forwarded so the hook can derive the listing PDA.
    #[account(address = crate::ID)]
    pub escrow_program: UncheckedAccount<'info>,

    pub hook_program: Program<'info, TicketHook>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct BuyTicket<'info> {
    #[account(mut, constraint = buyer.key() != seller.key() @ TicketError::CannotBuyOwnListing)]
    pub buyer: Signer<'info>,

    /// CHECK: Constrained to `listing.seller`; receives the listing rent.
    #[account(mut)]
    pub seller: UncheckedAccount<'info>,

    #[account(has_one = artist, has_one = usdc_mint)]
    pub event: Box<Account<'info, Event>>,

    #[account(
        seeds = [TICKET_SEED, ticket_mint.key().as_ref()],
        bump = ticket.bump,
        has_one = event,
    )]
    pub ticket: Box<Account<'info, Ticket>>,

    #[account(
        mut,
        close = seller,
        seeds = [LISTING_SEED, ticket_mint.key().as_ref()],
        bump = listing.bump,
        has_one = seller,
    )]
    pub listing: Box<Account<'info, Listing>>,

    /// CHECK: Constrained to `event.artist`.
    pub artist: UncheckedAccount<'info>,

    pub usdc_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        token::mint = usdc_mint,
        token::authority = buyer,
        token::token_program = usdc_token_program,
    )]
    pub buyer_usdc: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = usdc_mint,
        associated_token::authority = seller,
        associated_token::token_program = usdc_token_program,
    )]
    pub seller_usdc: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = usdc_mint,
        associated_token::authority = artist,
        associated_token::token_program = usdc_token_program,
    )]
    pub artist_usdc: Box<InterfaceAccount<'info, TokenAccount>>,

    pub ticket_mint: Box<InterfaceAccount<'info, Mint>>,

    /// CHECK: PDA that owns the escrow vault.
    #[account(seeds = [ESCROW_SEED, ticket_mint.key().as_ref()], bump)]
    pub escrow_authority: UncheckedAccount<'info>,

    #[account(
        mut,
        associated_token::mint = ticket_mint,
        associated_token::authority = escrow_authority,
        associated_token::token_program = token_program,
    )]
    pub escrow_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = ticket_mint,
        associated_token::authority = buyer,
        associated_token::token_program = token_program,
    )]
    pub buyer_ticket: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: Address checked by seeds; read by Token-2022.
    #[account(
        seeds = [EXTRA_ACCOUNT_METAS_SEED, ticket_mint.key().as_ref()],
        bump,
        seeds::program = hook_program.key(),
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,

    /// CHECK: This program; forwarded so the hook can derive the listing PDA.
    #[account(address = crate::ID)]
    pub escrow_program: UncheckedAccount<'info>,

    pub hook_program: Program<'info, TicketHook>,
    pub token_program: Program<'info, Token2022>,
    pub usdc_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum TicketError {
    #[msg("Listing price exceeds 110% of face value")]
    PriceExceedsResaleCap,
    #[msg("Price must be greater than zero")]
    InvalidPrice,
    #[msg("Face value must be greater than zero")]
    InvalidFaceValue,
    #[msg("Max supply must be greater than zero")]
    InvalidMaxSupply,
    #[msg("Event name is too long")]
    NameTooLong,
    #[msg("All tickets for this event have been minted")]
    SoldOut,
    #[msg("Sellers cannot buy their own listing")]
    CannotBuyOwnListing,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Listing price is above the buyer's maximum")]
    PriceAboveMaximum,
    #[msg("Payment mints with transfer fees are not supported")]
    TransferFeeMintNotSupported,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resale_cap_is_110_percent() {
        assert_eq!(max_resale_price(50_000_000).unwrap(), 55_000_000);
        assert_eq!(max_resale_price(u64::MAX).is_err(), true);
    }

    #[test]
    fn markup_is_split_evenly_with_artist() {
        assert_eq!(
            split_payment(55_000_000, 50_000_000).unwrap(),
            (52_500_000, 2_500_000)
        );
        assert_eq!(
            split_payment(50_000_000, 50_000_000).unwrap(),
            (50_000_000, 0)
        );
        assert_eq!(
            split_payment(40_000_000, 50_000_000).unwrap(),
            (40_000_000, 0)
        );
    }
}
