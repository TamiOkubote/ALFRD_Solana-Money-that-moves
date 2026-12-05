export const BANNER = String.raw`
 █████╗ ███╗   ██╗████████╗██╗      ███████╗ ██████╗ █████╗ ██╗     ██████╗
██╔══██╗████╗  ██║╚══██╔══╝██║      ██╔════╝██╔════╝██╔══██╗██║     ██╔══██╗
███████║██╔██╗ ██║   ██║   ██║█████╗███████╗██║     ███████║██║     ██████╔╝
██╔══██║██║╚██╗██║   ██║   ██║╚════╝╚════██║██║     ██╔══██║██║     ██╔═══╝
██║  ██║██║ ╚████║   ██║   ██║      ███████║╚██████╗██║  ██║███████╗██║
╚═╝  ╚═╝╚═╝  ╚═══╝   ╚═╝   ╚═╝      ╚══════╝ ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝`.slice(1)

/** Text progress bar, e.g. `██████░░░░`. */
export const bar = (value: number, total: number, width = 20): string => {
  const filled = total > 0 ? Math.min(width, Math.round((value / total) * width)) : 0
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

/** On-chain errors that show the anti-scalping rules doing their job. */
const RULE_ERRORS = ['TransferNotThroughEscrow', 'PriceExceedsResaleCap', 'DepositWithoutListing', 'PriceAboveMaximum', 'SoldOut', 'IsNotCurrentlyTransferring', 'CannotBuyOwnListing', 'ConstraintHasOne']

export const isRuleRejection = (detail: string): boolean => RULE_ERRORS.some((code) => detail.startsWith(code))
