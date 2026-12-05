import { clusterApiUrl } from '@solana/web3.js'

export const RPC_URL: string = import.meta.env.VITE_RPC_URL ?? clusterApiUrl('devnet')

const isLocal = /localhost|127\.0\.0\.1/.test(RPC_URL)

export function explorerUrl(kind: 'tx' | 'address', value: string): string {
  const cluster = isLocal
    ? `cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : RPC_URL.includes('mainnet')
      ? ''
      : 'cluster=devnet'
  return `https://explorer.solana.com/${kind}/${value}${cluster ? `?${cluster}` : ''}`
}

export const USDC_DECIMALS = 6
export const RESALE_CAP_PERCENT = 110

export const formatUsdc = (baseUnits: number | bigint): string =>
  (Number(baseUnits) / 10 ** USDC_DECIMALS).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  })

/** Plain decimal string (no locale grouping) suitable for an editable input. */
export const toInputValue = (baseUnits: number): string =>
  (baseUnits / 10 ** USDC_DECIMALS).toFixed(USDC_DECIMALS).replace(/\.?0+$/, '')

/** Parses a non-negative USDC amount like "55" or "55.5" into base units. */
export const toBaseUnits = (usdc: string): number => {
  const value = usdc.trim()
  if (!/^\d+(\.\d+)?$/.test(value)) throw new Error(`Invalid USDC amount: "${usdc}"`)
  return Math.round(Number(value) * 10 ** USDC_DECIMALS)
}

export const shortKey = (key: { toBase58(): string } | string): string => {
  const s = typeof key === 'string' ? key : key.toBase58()
  return `${s.slice(0, 4)}…${s.slice(-4)}`
}
