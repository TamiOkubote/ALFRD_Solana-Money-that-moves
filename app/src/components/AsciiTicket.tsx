interface Props {
  serial: number
  status: 'owned' | 'listed' | 'held'
}

const STAMP = { owned: ' YOURS  ', listed: ' LISTED ', held: ' TAKEN  ' }

export function AsciiTicket({ serial, status }: Props) {
  const no = `#${String(serial).padStart(4, '0')}`
  return (
    <pre className={`ascii-ticket ${status}`} aria-label={`Ticket ${no}, ${status}`}>
      {`╔══════════╦═╗
║ADMIT ONE ║░║
║  ${no.padEnd(8)}║░║
║[${STAMP[status]}]║░║
╚══════════╩═╝`}
    </pre>
  )
}
