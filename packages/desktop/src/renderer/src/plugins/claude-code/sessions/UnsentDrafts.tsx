import type { CodeSession } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { emit } from '../../../lib/bus'
import { useApp } from '../../../context'
import { expireDrafts, listDrafts, replaceDraft, subscribeDrafts } from '../../../lib/composerDrafts'
import { showToast } from '../../../lib/toast'
import { Button } from '../../../ui'
import { sessionDraftKey } from '../tab/draftKey'
import { t } from '../../../../../shared/i18n'

const PREFIX = sessionDraftKey('')

/** Coding sessions with text typed and not sent: jump to the tab, or discard the text, one or all (undoable from the toast). Newest first. */
export function UnsentDrafts({ byId, onOpen }: { byId: Map<string, CodeSession>; onOpen: (s: CodeSession) => void }) {
  const { agents } = useApp()
  const [, bump] = useState(0)
  useEffect(() => {
    const off = subscribeDrafts(() => bump((n) => n + 1))
    const old = expireDrafts() // here and not on load, so the Undo is on screen when they go
    if (old.length) showToast(t('Old drafts deleted'), { ms: 10_000, undo: { label: t('Undo'), run: () => { for (const d of old) replaceDraft(d.id, '', d.text) } } })
    return off
  }, [])
  const rows = listDrafts(PREFIX).flatMap((d) => { const s = byId.get(d.id); return s ? [{ s, text: d.text }] : [] })
  // A Bot's chat draft is stored under the Bot's own id: it lists beside the coding ones and opens that chat.
  const bots = listDrafts('').flatMap((d) => { const a = agents.find((x) => x.id === d.id); return a ? [{ a, text: d.text }] : [] })
  if (!rows.length && !bots.length) return null
  // Only the rows shown: one hidden by the project filter is kept.
  const clearAll = () => {
    const gone = [...bots.map(({ a, text }) => [a.id, text] as const), ...rows.map(({ s, text }) => [sessionDraftKey(s.id), text] as const)]
    for (const [id, text] of gone) replaceDraft(id, text, '')
    showToast(t('Drafts discarded'), { ms: 10_000, undo: { label: t('Undo'), run: () => { for (const [id, text] of [...gone].reverse()) replaceDraft(id, '', text) } } })
  }
  return (
    <section className="pane-section ss-group" aria-label={t('Unsent drafts')} data-testid="sessions-drafts">
      <div className="ss-draft-head">
        <h3 className="ss-recent-h">{t('Unsent drafts')}</h3>
        <Button variant="ghost" size="sm" data-testid="drafts-clear" onClick={clearAll}>{t('Clear all')}</Button>
      </div>
      <ul className="list compact">
        {bots.map(({ a, text }) => (
          <li key={a.id} className="item-col pane-tile ss-tile" data-testid="bot-draft">
            <Button variant="ghost" className="pane-row ss-row" data-testid="draft-open" onClick={() => emit('navigate', `chat:${a.id}`)}>
              <span className="ss-main">
                <span className="truncate item-title" title={a.name}>{a.name}</span>
                <span className="hint ss-draft-text">{text.replace(/\s+/g, ' ')}</span>
              </span>
            </Button>
            <span className="ss-acts">
              <Button variant="ghost" size="sm" className="icon" icon="x" aria-label={`Discard the draft to ${a.name}`} tip="Discard draft" data-testid="draft-discard"
                onClick={() => { replaceDraft(a.id, text, ''); showToast(t('Draft discarded'), { ms: 6000, undo: { label: t('Undo'), run: () => replaceDraft(a.id, '', text) } }) }} />
            </span>
          </li>
        ))}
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
                onClick={() => { replaceDraft(sessionDraftKey(s.id), text, ''); showToast(t('Draft discarded'), { ms: 6000, undo: { label: t('Undo'), run: () => replaceDraft(sessionDraftKey(s.id), '', text) } }) }} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
