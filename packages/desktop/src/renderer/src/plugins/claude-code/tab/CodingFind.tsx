import { useEffect, useRef, useState, type RefObject } from 'react'
import { FindBar } from '../../docs/FindBar'
import { clearPaint, paint, rangesIn } from '../../../lib/threadFind'
import { findRows } from './findRows'
import type { Row } from './model'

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
    const t = setTimeout(() => {
      const box = root.current
      if (!box) return
      const el = box.querySelector(`[data-seq="${seq}"]`)
      const target = paint(rangesIn(box, q), el ? rangesIn(el, q) : [])
      ;(target ?? el)?.scrollIntoView({ block: 'center' }) // a jump: a glide makes every match arrive late in a long thread
    }, 120)
    return () => clearTimeout(t)
  }, [seq, q, root]) // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: 1 | -1) => setIdx((i) => (i + d + matches.length) % matches.length)
  return <FindBar q={q} onQ={setQ} count={matches.length} idx={Math.min(idx, Math.max(0, matches.length - 1))} onStep={step} onClose={onClose} input={input} />
}
