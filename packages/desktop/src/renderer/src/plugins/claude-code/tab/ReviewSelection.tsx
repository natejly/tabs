import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { CodeSession } from '@boathouse/protocol'
import { errText } from '../../../api'
import { useApp } from '../../../context'
import { on } from '../../../lib/bus'
import { play, readState, speechSupported, stop as stopRead, useReadState } from '../../../lib/readAloud'
import { Button } from '../../../ui'
import { askSideChat } from './askSideChat'
import { addReview, lineAt, MarksContext, useReviews, REVIEW_TEXT_MAX, type ReviewItem } from './reviewComments'
import { t } from '../../../../../shared/i18n'

type Target = Omit<ReviewItem, 'id' | 'kind' | 'comment'> & { /** `reply` mode: the rest of the reply from the selection's start, what Read from here speaks. */ rest?: string }
/** `diff`: lines of a changed file (rows carry data-no, their section data-path). `file`: the open file's text, which `path` names. `reply`: any text in the transcript. */
export type ReviewMode = 'diff' | 'file' | 'reply'
const EDGE = 12, GAP = 8 // the same room SelectionQuote keeps

const stripRest = ({ rest: _r, ...t }: Target): Omit<Target, 'rest'> => t
const within = (root: Element, r: Range) => root.contains(r.commonAncestorContainer)

/** What the selection covers in this mode, or null when it is not something to comment on. */
function resolve(root: HTMLElement, mode: ReviewMode, path: string | undefined, sel: Selection): Target | null {
  const r = sel.getRangeAt(0)
  const text = sel.toString()
  if (!text.trim() || !within(root, r)) return null
  if (mode === 'reply') {
    const block = (r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement)?.closest<HTMLElement>('.ct-text[data-seq]')
    let rest: string | undefined
    if (block) { const tail = document.createRange(); tail.setStart(r.startContainer, r.startOffset); tail.selectNodeContents(block); tail.setStart(r.startContainer, r.startOffset); rest = tail.toString() }
    return { excerpt: text.trim(), ...(block ? { msg: block.dataset.seq } : {}), ...(rest ? { rest } : {}) }
  }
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
export function ReviewSelection({ root, sid, mode, path, session }: { root: RefObject<HTMLElement | null>; sid: string; mode: ReviewMode; path?: string; /** `reply` mode: the session, for Ask in side chat. */ session?: CodeSession }) {
  const { toast } = useApp()
  const reading = useReadState()
  const [bar, setBar] = useState<{ x: number; top: number; bottom: number; t: Target } | null>(null)
  const [note, setNote] = useState<string | null>(null) // null = not writing one
  const writing = useRef(false)
  useEffect(() => () => { if (mode === 'reply' && readState().id === 'selection') stopRead() }, [mode]) // leaving the tab ends the reading
  writing.current = note !== null
  const barRef = useRef(bar)
  barRef.current = bar
  useEffect(() => {
    const close = () => { setBar(null); setNote(null) }
    const change = () => {
      if (writing.current) return // the textarea took the selection; the target stays
      const el = root.current, s = window.getSelection()
      if (!el || !s || s.rangeCount === 0) return setBar(null)
      const t = resolve(el, mode, path, s)
      if (!t) return setBar(null)
      const b = s.getRangeAt(0).getBoundingClientRect()
      setBar((cur) => (cur && cur.t.excerpt === t.excerpt && cur.t.start === t.start && cur.t.path === t.path ? cur : { x: b.left + b.width / 2, top: b.top, bottom: b.bottom, t }))
    }
    const unCite = mode === 'reply' ? on('cite-selection', (d) => { const g = d as { done?: boolean } | undefined; const b = barRef.current; if (!g || g.done || !b || writing.current) return; addReview(sid, { kind: 'quote', ...stripRest(b.t) }); window.getSelection()?.removeAllRanges(); setBar(null); g.done = true }) : undefined // the chat.citeSelection key
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('selectionchange', change); document.addEventListener('keydown', key)
    return () => { unCite?.(); document.removeEventListener('selectionchange', change); document.removeEventListener('keydown', key) }
  }, [root, mode, path, sid])
  const box = useRef<HTMLDivElement>(null)
  // Above the lines, below them when there is no room, never out of the window; measured again when Comment makes it larger.
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !bar) return
    const w = el.offsetWidth, h = el.offsetHeight, above = bar.top - h - GAP
    el.style.left = `${Math.max(EDGE, Math.min(bar.x - w / 2, window.innerWidth - w - EDGE))}px`
    el.style.top = `${Math.max(EDGE, Math.min(above >= EDGE ? above : bar.bottom + GAP, window.innerHeight - h - EDGE))}px`
  }, [bar, note === null])
  if (!bar) return null
  const done = () => { window.getSelection()?.removeAllRanges(); setBar(null); setNote(null) }
  const add = (kind: ReviewItem['kind'], comment?: string) => { addReview(sid, { kind, ...stripRest(bar.t), ...(comment ? { comment } : {}) }); done() }
  const sendable = note !== null && note.trim().length > 0
  return createPortal(
    <div ref={box} className="selection-quote rc-bar" role="toolbar" aria-label={t('Review selection')} onMouseDown={(e) => { if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault() }}>
      {note === null ? <>
        <Button size="sm" variant="ghost" onClick={() => add('quote')}>{mode === 'reply' ? t('Cite') : t('Quote')}</Button>
        {mode !== 'reply' && <Button size="sm" variant="ghost" onClick={() => setNote('')}>{t('Comment')}</Button>}
        {mode === 'reply' && session && <Button size="sm" variant="ghost" onClick={() => { const t = bar.t.excerpt; done(); askSideChat(session, t).catch((e) => toast(errText(e))) }}>{t('Ask in side chat')}</Button>}
        {mode === 'reply' && bar.t.rest && speechSupported() && <Button size="sm" variant="ghost" icon="speaker" onClick={() => { if (reading.id === 'selection') stopRead(); else play('selection', { text: bar.t.rest! }) }}>{reading.id === 'selection' ? t('Stop reading') : t('Read from here')}</Button>}
      </> : <div className="rc-edit">
        <textarea className="ui-field rc-note" autoFocus rows={3} maxLength={REVIEW_TEXT_MAX} value={note} placeholder={t('Say what to change')} aria-label={t('Review comment')}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNote(null); return } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (sendable) add('comment', note.trim()) } }} />
        <div className="rc-row"><Button size="sm" variant="ghost" onClick={() => setNote(null)}>{t('Cancel')}</Button><Button size="sm" variant="primary" disabled={!sendable} onClick={() => add('comment', note.trim())}>{t('Add comment')}</Button></div>
      </div>}
    </div>,
    document.body,
  )
}

/** Gives the diff or file below it this session's waiting chips, so a commented line shows a mark in the gutter. */
export function Marks({ sid, children }: { sid: string; children: ReactNode }) {
  return <MarksContext.Provider value={useReviews(sid)}>{children}</MarksContext.Provider>
}
