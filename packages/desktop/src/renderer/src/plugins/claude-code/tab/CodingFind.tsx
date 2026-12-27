import { useEffect, useRef, useState, type RefObject } from 'react'
import { FindBar } from '../../docs/FindBar'
import { clearPaint, paint, rangesIn, reveal } from '../../../lib/threadFind'
import { findRows } from './findRows'
import type { Row } from './model'

/** Until the folds that are opening under `el` have their full height: the box cannot scroll to the end of one before. */
const opened = (el: Element): Promise<unknown> => Promise.all(el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows').map((a) => a.finished.catch(() => undefined)))

/** Find in a coding session (⌘F): matches come from the whole history; `show` pulls a match into the drawn window and opens what folds it, then the visible text is highlighted. */
export function CodingFind({ rows, root, show, onClose }: { rows: readonly Row[]; root: RefObject<HTMLElement>; show(seq: number | null): void; onClose(): void }) {
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const matches = findRows(rows, q)
  useEffect(() => { input.current?.focus(); input.current?.select() }, [])
  useEffect(() => () => { clearPaint(); show(null) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setIdx(Math.max(0, matches.length - 1)) }, [q]) // eslint-disable-line react-hooks/exhaustive-deps -- newest first: the reader is at the bottom
  const seq = matches[Math.min(idx, matches.length - 1)]
  useEffect(() => {
    if (!q.trim() || seq === undefined || !root.current) { clearPaint(); show(null); return }
    show(seq)
    let off = false
    const t = setTimeout(async () => {
      const box = root.current, el = box?.querySelector(`[data-seq="${seq}"]`)
      if (!box) return
      paint(rangesIn(box, q), el ? rangesIn(el, q) : [])
      await opened(box)
      if (off || !el) return
      const match = rangesIn(el, q)[0]
      if (match) reveal(match, box)
      else el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
    return () => { off = true; clearTimeout(t) }
  }, [seq, q, root]) // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: 1 | -1) => setIdx((i) => (i + d + matches.length) % matches.length)
  return <FindBar q={q} onQ={setQ} count={matches.length} idx={Math.min(idx, Math.max(0, matches.length - 1))} onStep={step} onClose={onClose} input={input} />
}
