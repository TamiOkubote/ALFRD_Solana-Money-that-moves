import type { ActivityEntry } from '../lib/activity'
import { explorerUrl } from '../lib/config'

export function ActivityLog({ entries }: { entries: ActivityEntry[] }) {
  return (
    <section className="card">
      <h2>Activity</h2>
      {entries.length === 0 && <p className="muted">Transactions and on-chain rejections appear here.</p>}
      <ul className="log">
        {entries.map((e) => (
          <li key={e.id} className={e.ok ? 'ok' : 'err'}>
            <strong>{e.ok ? '✓' : '✗'} {e.label}</strong>
            <span>{e.detail}</span>
            {e.sig && (
              <a href={explorerUrl('tx', e.sig)} target="_blank" rel="noreferrer">
                view tx
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
