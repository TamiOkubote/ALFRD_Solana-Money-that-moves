interface Props {
  serial: number
  status: 'owned' | 'listed' | 'held'
  /** Overrides the stamp text (max 8 chars). */
  stamp?: string
}

const STAMP = { owned: ' YOURS  ', listed: ' LISTED ', held: ' TAKEN  ' }

export function AsciiTicket({ serial, status, stamp }: Props) {
  const no = `#${String(serial).padStart(4, '0')}`
  return (
    <pre className={`ascii-ticket ${status}`} aria-label={`Ticket ${no}, ${status}`}>
      {`╔══════════╦═╗
║ADMIT ONE ║░║
║  ${no.padEnd(8)}║░║
║[${stamp ? stamp.slice(0, 8).padEnd(8) : STAMP[status]}]║░║
╚══════════╩═╝`}
    </pre>
  )
}
