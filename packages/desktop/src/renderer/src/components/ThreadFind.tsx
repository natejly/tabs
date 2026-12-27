import { useEffect, useRef, useState, type RefObject } from 'react'
import { api } from '../api'
import { FindBar } from '../plugins/docs/FindBar'
import { clearPaint, paint, rangesIn } from '../lib/threadFind'

/** Find in thread (⌘F): the server finds the matches in the whole history, `ensure` pulls an older one into the feed, and the visible text is highlighted. */
export function ThreadFind({ agentId, sessionId, root, ensure, onClose }: { agentId: string; sessionId: string; root: RefObject<HTMLElement>; ensure(seq: number): Promise<void>; onClose(): void }) {
  const [q, setQ] = useState('')
  const [matches, setMatches] = useState<{ entryId: string; seq: number }[]>([])
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus(); input.current?.select() }, [])
  useEffect(() => () => clearPaint(), [])
  useEffect(() => {
    let off = false
    const t = setTimeout(() => {
      if (!q.trim()) { setMatches([]); clearPaint(); return }
      api.findInThread(agentId, q, sessionId).then((r) => { if (!off) { setMatches(r.matches); setIdx(Math.max(0, r.matches.length - 1)) } }).catch(() => { if (!off) setMatches([]) }) // newest first: the reader is at the bottom
    }, 150)
    return () => { off = true; clearTimeout(t) }
  }, [q, agentId, sessionId])
  useEffect(() => {
    const m = matches[idx]
    if (!m || !root.current) return
    let off = false
    void ensure(m.seq).then(() => setTimeout(() => {
      if (off || !root.current) return
      const el = root.current.querySelector(`[id="entry-${m.entryId}"]`)
      const target = paint(rangesIn(root.current, q), el ? rangesIn(el, q) : [])
      ;(target ?? el)?.scrollIntoView({ block: 'center' }) // a jump: a glide makes every match arrive late in a long thread
    }, 60))
    return () => { off = true }
  }, [matches, idx, q, root]) // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: 1 | -1) => setIdx((i) => (i + d + matches.length) % matches.length)
  return <FindBar q={q} onQ={setQ} count={matches.length} idx={idx} onStep={step} onClose={onClose} input={input} />
}
