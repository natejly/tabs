import type { CodeSession } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { listDrafts, setDraft } from '../../../lib/composerDrafts'
import { subscribeDrafts } from '../../../lib/composerDrafts'
import { showToast } from '../../../lib/toast'
import { Button } from '../../../ui'
import { sessionDraftKey } from '../tab/draftKey'

const PREFIX = sessionDraftKey('')

/** Coding sessions with text typed and not sent: jump to the tab, or discard the text (undoable from the toast). Newest first. */
export function UnsentDrafts({ byId, onOpen }: { byId: Map<string, CodeSession>; onOpen: (s: CodeSession) => void }) {
  const [, bump] = useState(0)
  useEffect(() => subscribeDrafts(() => bump((n) => n + 1)), [])
  const rows = listDrafts(PREFIX).flatMap((d) => { const s = byId.get(d.id); return s ? [{ s, text: d.text }] : [] })
  if (!rows.length) return null
  return (
    <section className="pane-section ss-group" aria-label="Unsent drafts" data-testid="sessions-drafts">
      <h3 className="ss-recent-h">Unsent drafts</h3>
      <ul className="list compact">
        {rows.map(({ s, text }) => (
          <li key={s.id} className="item-col pane-tile ss-tile">
            <Button variant="ghost" className="pane-row ss-row" data-testid="draft-open" onClick={() => onOpen(s)}>
              <span className="ss-main">
                <span className="truncate item-title" title={s.title}>{s.title}</span>
                <span className="hint ss-draft-text">{text.replace(/\s+/g, ' ')}</span>
              </span>
            </Button>
            <span className="ss-acts">
              <Button variant="ghost" size="sm" className="icon" icon="x" aria-label={`Discard the draft in ${s.title}`} tip="Discard draft" data-testid="draft-discard"
                onClick={() => { setDraft(sessionDraftKey(s.id), ''); showToast('Draft discarded', { ms: 6000, undo: { label: 'Undo', run: () => setDraft(sessionDraftKey(s.id), text) } }) }} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
