import type { EntryBody } from '@grokbot/protocol'
import { ProactiveBadge } from './ProactiveBadge'

type Digest = Extract<EntryBody, { kind: 'digest' }>

/** Best-effort scroll to an entry already loaded in the transcript. */
const jump = (entryId: string) => {
  const el = document.getElementById(`entry-${entryId}`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.add('flash')
  setTimeout(() => el.classList.remove('flash'), 1600)
}

export function DigestCard({ digest }: { digest: Digest }) {
  return (
    <section className="digest" aria-label="Your digest">
      <h3 className="digest-title">Your digest</h3>
      {digest.items.length === 0 && <p className="muted">Nothing to report.</p>}
      <ul>
        {digest.items.map((it, i) => (
          <li key={it.entryId || i}>
            <ProactiveBadge source={it.source} why={it.why} />
            <button
              type="button" className="digest-preview" disabled={!it.entryId}
              onClick={() => jump(it.entryId)} title="Jump to message"
            >
              {it.preview}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
