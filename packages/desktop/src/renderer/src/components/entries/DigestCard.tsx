import type { EntryBody } from '@boathouse/protocol'
import { Tip } from '../../ui'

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
  const items = digest.items.filter((it) => it.preview.trim())
  return (
    <section className="digest" aria-label="Your digest">
      <h3 className="digest-title">Your digest</h3>
      {items.length === 0 && <p className="muted">Nothing new</p>}
      <ul>
        {items.map((it, i) => (
          <li key={it.entryId || i}>
            <Tip label="Jump to message"><button
              type="button" className="digest-preview" disabled={!it.entryId}
              onClick={() => jump(it.entryId)}>
              {it.preview}
            </button></Tip>
          </li>
        ))}
      </ul>
    </section>
  )
}
