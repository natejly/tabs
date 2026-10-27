import type { ContextResponse } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { Icon } from './icons'

const k = (n: number) => `${n < 10_000 ? (n / 1000).toFixed(1) : Math.round(n / 1000)}k`

/** How full the Bot's context is. Hidden when the server can't tell (older server, fetch failure). */
export function ContextBar({ agentId, tick, onNewChat }: { agentId: string; tick: number; onNewChat(): void }) {
  const { selected } = useApp()
  const session = selected?.currentSessionId
  const [data, setData] = useState<ContextResponse | null>(null)
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let off = false
    api.context(agentId).then((r) => !off && setData(r)).catch(() => !off && setData(null))
    return () => { off = true }
  }, [agentId, session, tick])
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  if (!data) return null
  const pct = Math.min(100, Math.round((data.used / data.window) * 100))
  const level = pct > 85 ? 'bad' : pct >= 60 ? 'warn' : 'ok'
  // Before the first request `used` is 0 but the breakdown is already estimated; scale bars to whichever is larger.
  const estimate = data.breakdown.reduce((n, b) => n + b.tokens, 0)
  const total = Math.max(data.used, estimate, 1)
  return (
    <div className="ctx" ref={root} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button type="button" className={`ctx-btn ${level}`} aria-label={`Context ${pct}% full${level === 'bad' ? ', nearly full' : level === 'warn' ? ', running low' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)}>
        <span className="ctx-track" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
        <span className="ctx-label">{k(data.used)} / {k(data.window)}</span>
      </button>
      {(open || hover) && (
        <div className="ctx-pop" role="dialog" aria-label="Context breakdown">
          <div className="ctx-head"><strong>Context {pct}% full</strong><span>{data.used ? `${data.used.toLocaleString()} / ${data.window.toLocaleString()} tokens` : `~${estimate.toLocaleString()} tokens before your first message`}</span></div>
          <ul>
            {data.breakdown.map((b) => (
              <li key={b.label}>
                <span>{b.label}</span><span className="num">{k(b.tokens)}</span>
                <span className="ctx-track sm" aria-hidden="true"><span style={{ width: `${Math.min(100, (b.tokens / total) * 100)}%` }} /></span>
              </li>
            ))}
          </ul>
          <div className="ctx-cached">Cached: {data.cachedPct}%</div>
          {level === 'bad' && <button type="button" className="btn sm primary" onClick={() => { setOpen(false); onNewChat() }}><Icon name="newchat" /> Start a new chat</button>}
          <p className="ctx-note">Older tool results are cleared and long chats are compacted automatically.</p>
        </div>
      )}
    </div>
  )
}
