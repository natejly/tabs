import { useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { FindBar } from '../../docs/FindBar'
import { clearPaint, paint, rangesIn } from '../../../lib/threadFind'
import { findRows } from './findRows'
import type { Row } from './model'

/** For a match no single piece of text holds (it runs across a link or bold words): its row. */
const whole = (el: Element): Range => { const r = document.createRange(); r.selectNode(el); return r }

/** Find in a coding session (⌘F): matches come from the whole history; `show` pulls a match into the drawn window and opens what folds it, then the visible text is highlighted and `goTo` brings it into view. */
export function CodingFind({ rows, root, show, goTo, onClose }: { rows: readonly Row[]; root: RefObject<HTMLElement>; show(seq: number | null): void; goTo(match: Range): void; onClose(): void }) {
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const matches = findRows(rows, q)
  useEffect(() => { input.current?.focus(); input.current?.select() }, [])
  useEffect(() => () => { clearPaint(); show(null) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const search = (v: string) => { setQ(v); setIdx(Math.max(0, findRows(rows, v).length - 1)) } // newest first: the reader is at the bottom
  const seq = matches[Math.min(idx, matches.length - 1)]
  useEffect(() => {
    if (!q.trim() || seq === undefined) { clearPaint(); show(null); return }
    const raf = requestAnimationFrame(() => {
      flushSync(() => show(seq)) // back once the row is drawn and its folds are open, however long that takes
      const box = root.current, el = box?.querySelector(`[data-seq="${seq}"]`)
      if (!box) return
      const match = [el?.querySelector('.collapse.open'), el].flatMap((n) => (n ? rangesIn(n, q) : []))[0] // what opened first: a question's folded line repeats its answer, cut off
      paint(rangesIn(box, q), match ? [match] : [])
      if (el) goTo(match ?? whole(el))
    })
    return () => cancelAnimationFrame(raf)
  }, [seq, q, root]) // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: 1 | -1) => setIdx((i) => (i + d + matches.length) % matches.length)
  return <FindBar q={q} onQ={search} count={matches.length} idx={Math.min(idx, Math.max(0, matches.length - 1))} onStep={step} onClose={onClose} input={input} />
}
