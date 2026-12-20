import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../../ui'
import { addReview, lineAt, REVIEW_TEXT_MAX, type ReviewItem } from './reviewComments'

type Target = Omit<ReviewItem, 'id' | 'kind' | 'comment'>
/** `diff`: lines of a changed file (rows carry data-no, their section data-path). `file`: the open file's text, which `path` names. `reply`: any text in the transcript. */
export type ReviewMode = 'diff' | 'file' | 'reply'

const within = (root: Element, r: Range) => root.contains(r.commonAncestorContainer)

/** What the selection covers in this mode, or null when it is not something to comment on. */
function resolve(root: HTMLElement, mode: ReviewMode, path: string | undefined, sel: Selection): Target | null {
  const r = sel.getRangeAt(0)
  const text = sel.toString()
  if (!text.trim() || !within(root, r)) return null
  if (mode === 'reply') return { excerpt: text.trim() }
  if (mode === 'file') {
    const code = root.querySelector('.fr-src code')
    if (!code || !path || !code.contains(r.startContainer) || !code.contains(r.endContainer)) return null
    const upTo = (c: Node, o: number) => { const x = document.createRange(); x.setStart(code, 0); x.setEnd(c, o); return x.toString() }
    const start = lineAt(upTo(r.startContainer, r.startOffset), Infinity)
    const body = text.replace(/\n$/, '')
    return { path, start, end: start + body.split('\n').length - 1, excerpt: body }
  }
  const rows = [...root.querySelectorAll<HTMLElement>('[data-no]')].filter((el) => r.intersectsNode(el))
  const file = rows[0]?.closest<HTMLElement>('[data-path]')?.dataset.path
  const mine = rows.filter((el) => el.closest<HTMLElement>('[data-path]')?.dataset.path === file)
  if (!file || !mine.length) return null
  const kept = mine.some((el) => el.dataset.k !== 'del') ? mine.filter((el) => el.dataset.k !== 'del') : mine // a mixed pick is numbered in the new file
  const nos = kept.map((el) => Number(el.dataset.no))
  const lines = mine.map((el) => (el.textContent ?? '').slice(el.querySelector('.cd-no')?.textContent?.length ?? 0))
  return { path: file, start: Math.min(...nos), end: Math.max(...nos), ...(kept[0]!.dataset.k === 'del' ? { old: true } : {}), excerpt: lines.join('\n') }
}

/** A floating Quote / Comment pair over a selection inside `root`. Quote adds the lines to the session composer as a chip; Comment asks for a note first (⌘Enter adds, Esc cancels). */
export function ReviewSelection({ root, sid, mode, path }: { root: RefObject<HTMLElement | null>; sid: string; mode: ReviewMode; path?: string }) {
  const [bar, setBar] = useState<{ x: number; y: number; t: Target } | null>(null)
  const [note, setNote] = useState<string | null>(null) // null = not writing one
  const writing = useRef(false)
  writing.current = note !== null
  useEffect(() => {
    const close = () => { setBar(null); setNote(null) }
    const change = () => {
      if (writing.current) return // the textarea took the selection; the target stays
      const el = root.current, s = window.getSelection()
      if (!el || !s || s.rangeCount === 0) return setBar(null)
      const t = resolve(el, mode, path, s)
      if (!t) return setBar(null)
      const b = s.getRangeAt(0).getBoundingClientRect()
      setBar((cur) => (cur && cur.t.excerpt === t.excerpt && cur.t.start === t.start && cur.t.path === t.path ? cur : { x: b.left + b.width / 2, y: b.top, t }))
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('selectionchange', change); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('selectionchange', change); document.removeEventListener('keydown', key) }
  }, [root, mode, path])
  if (!bar) return null
  const done = () => { window.getSelection()?.removeAllRanges(); setBar(null); setNote(null) }
  const add = (kind: ReviewItem['kind'], comment?: string) => { addReview(sid, { kind, ...bar.t, ...(comment ? { comment } : {}) }); done() }
  const sendable = note !== null && note.trim().length > 0
  return createPortal(
    <div className="selection-quote rc-bar" role="toolbar" aria-label="Review selection" style={{ left: bar.x, top: Math.max(8, bar.y - (note === null ? 38 : 130)) }} onMouseDown={(e) => { if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault() }}>
      {note === null ? <>
        <Button size="sm" variant="ghost" onClick={() => add('quote')}>{mode === 'reply' ? 'Cite' : 'Quote'}</Button>
        {mode !== 'reply' && <Button size="sm" variant="ghost" onClick={() => setNote('')}>Comment</Button>}
      </> : <div className="rc-edit">
        <textarea className="ui-field rc-note" autoFocus rows={3} maxLength={REVIEW_TEXT_MAX} value={note} placeholder="Say what to change" aria-label="Review comment"
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNote(null); return } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (sendable) add('comment', note.trim()) } }} />
        <div className="rc-row"><Button size="sm" variant="ghost" onClick={() => setNote(null)}>Cancel</Button><Button size="sm" variant="primary" disabled={!sendable} onClick={() => add('comment', note.trim())}>Add comment</Button></div>
      </div>}
    </div>,
    document.body,
  )
}
