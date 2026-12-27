import { useState } from 'react'
import type { CodeSession } from '@boathouse/protocol'
import { Button } from '../../../ui'
import { openView } from './CodeSessionTab'
import { requestOpenFile } from './openFile'
import { addReview, copyReview, noteReview, refOf, removeReview, REPLY_OPENING, REVIEW_TEXT_MAX, type ReviewItem } from './reviewComments'
import { t } from '../../../../../shared/i18n'

/** Where a chip came from: a file chip opens that file at its line (a removed line opens the diff); a quote from a reply scrolls the transcript back to it, in the chip's own tab: other sessions stay in the page, with the same reply numbers. */
export function jumpTo(s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, i: ReviewItem, from: Element): void {
  if (i.path) {
    if (i.old) return openView(s, 'diff', 'Diff')
    requestOpenFile(s.id, i.path, i.start)
    return openView(s, 'files', 'Files')
  }
  const row = i.msg ? (from.closest('.stage-item') ?? document).querySelector<HTMLElement>(`.ct-text[data-seq="${CSS.escape(i.msg)}"]`) : null
  if (!row) return
  row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  row.classList.add('rc-flash'); setTimeout(() => row.classList.remove('rc-flash'), 1400)
}

function Chip({ s, r }: { s: CodeSession; r: ReviewItem }) {
  const [edit, setEdit] = useState<string | null>(null)
  const done = (keep: boolean) => { if (keep && edit !== null) noteReview(s.id, r.id, edit); setEdit(null) }
  return (
    <li className="ct-att-chip rc-chip" data-kind={r.kind} tabIndex={0} title={r.comment ? `${r.comment}\n\n${r.excerpt}` : r.excerpt}
      onCopy={(e) => { e.preventDefault(); copyReview(e, r) }}>
      {edit === null ? <>
        <Button size="sm" variant="ghost" className="ct-att-name truncate rc-open" aria-label={`Show ${refOf(r)}`} onClick={(e) => jumpTo(s, r, e.currentTarget)}><span className="rc-ref">{refOf(r)}</span>{r.comment ? `: ${r.comment}` : ''}</Button>
        <Button size="sm" variant="ghost" icon="edit" aria-label={`${r.comment ? 'Edit' : 'Add'} comment on ${refOf(r)}`} tip={r.comment ? 'Edit comment' : 'Add a comment'} onClick={() => setEdit(r.comment ?? '')} />
      </> : <textarea className="ui-field rc-note rc-inline" autoFocus rows={2} maxLength={REVIEW_TEXT_MAX} value={edit} aria-label={`Comment on ${refOf(r)}`} placeholder={t('Say what to change')}
        onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false) } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) { e.preventDefault(); done(true) } }} />}
      <Button size="sm" variant="ghost" icon="x" className="ct-att-x" aria-label={`Remove ${refOf(r)}`} onClick={() => removeReview(s.id, r.id)} />
    </li>
  )
}

/** The quotes, comments and replies waiting above the session composer: click one to see where it came from, the pencil edits its comment, Cmd+C copies it (a paste in the box brings it back), x removes it (Cmd+Z in the empty box undoes). */
export function ReviewChips({ s, items, busy, onSend }: { s: CodeSession; items: ReviewItem[]; busy: boolean; onSend: () => void }) {
  if (!items.length) return null
  const n = items.filter((i) => i.kind !== 'reply').length, replies = items.length - n
  return <ul className="ct-att" aria-label={t('Review comments')} data-testid="ct-reviews">
    {items.map((r) => <Chip key={r.id} s={s} r={r} />)}
    <li className="ct-att-chip rc-chip"><Button size="sm" variant="secondary" disabled={busy} onClick={onSend}>{t('Send {v0}', { v0: n ? `${n} ${n === 1 ? 'comment' : 'comments'}` : `${replies} ${replies === 1 ? 'reply' : 'replies'}` })}</Button></li>
  </ul>
}

/** "Reply to this response": adds a chip that carries only which response it is and how it opened, no copy of the text. Shows on hover under a reply. */
export function ReplyButton({ sid, seq, text }: { sid: string; seq: number; text: string }) {
  return <Button size="sm" variant="ghost" icon="reply" className="rc-reply" aria-label={t('Reply to this response')} tip="Reply to this response" onClick={() => addReview(sid, { kind: 'reply', msg: String(seq), excerpt: text.trim().replace(/\s+/g, ' ').slice(0, REPLY_OPENING) })} />
}
