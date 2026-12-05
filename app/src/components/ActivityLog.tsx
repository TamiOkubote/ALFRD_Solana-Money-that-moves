import type { ActivityEntry } from '../lib/activity'
import { isRuleRejection } from '../lib/ascii'
import { explorerUrl } from '../lib/config'

const time = (id: number) => new Date(id).toLocaleTimeString([], { hour12: false })

export function ActivityLog({ entries }: { entries: ActivityEntry[] }) {
  return (
    <section className="card terminal">
      <h2>Activity log</h2>
      <ul className="log">
        {entries.length === 0 && (
          <li className="muted">
            &gt; waiting for transactions<span className="cursor">█</span>
          </li>
        )}
        {entries.map((e) => {
          const blocked = !e.ok && isRuleRejection(e.detail)
          const tag = e.ok ? '[ OK ]' : blocked ? '[BLOCKED]' : '[FAIL]'
          return (
            <li key={e.id} className={e.ok ? 'ok' : blocked ? 'blocked' : 'err'}>
              <span>
                <span className="muted">{time(e.id)}</span> <strong>{tag}</strong> {e.label}
              </span>
              <span className="detail">
                {blocked ? '  └─ contract says no: ' : '  └─ '}
                {e.detail}
              </span>
              {e.sig && (
                <a href={explorerUrl('tx', e.sig)} target="_blank" rel="noreferrer">
                  {'  └─ view tx ↗'}
                </a>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
