import { useMemo } from 'react'
import { AnchorProvider } from '@coral-xyz/anchor'
import { useAnchorWallet, useConnection } from '@solana/wallet-adapter-react'

export function useProvider(): AnchorProvider | null {
  const { connection } = useConnection()
  const wallet = useAnchorWallet()
  return useMemo(
    () => (wallet ? new AnchorProvider(connection, wallet, { commitment: 'confirmed' }) : null),
    [connection, wallet],
  )
}
