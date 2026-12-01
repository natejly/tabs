import type { ContextResponse } from '@boathouse/protocol'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { openPanel } from '../lib/stage'
import { Icon } from './icons'
import { Button } from '../ui'

const k = (n: number) => `${n < 10_000 ? (n / 1000).toFixed(1) : Math.round(n / 1000)}k`

/** Per-category token bars, scaled to `total`. Shared by the Bot's popover and the coding Details panel. */
export function ContextBreakdown({ breakdown, total }: { breakdown: { label: string; tokens: number }[]; total: number }) {
  return (
    <ul className="ctx-list">
      {breakdown.map((b) => (
        <li key={b.label}>
          <span>{b.label}</span><span className="num">{k(b.tokens)}</span>
          <span className="ctx-track sm" aria-hidden="true"><span style={{ width: `${Math.min(100, (b.tokens / Math.max(total, 1)) * 100)}%` }} /></span>
        </li>
      ))}
    </ul>
  )
}

/** How full the Bot's context is. Hidden when the server can't tell (older server, fetch failure). */
export function ContextBar({ agentId, tick, onNewChat }: { agentId: string; tick: number; onNewChat(): void }) {
  const { selected, devMode } = useApp()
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

  // The ring is always there for a Bot (empty until the server answers). Dev mode: a click opens the Context view as a tab; otherwise the breakdown popover.
  const pct = data ? Math.min(100, Math.round((data.used / data.window) * 100)) : 0
  const level = pct > 85 ? 'bad' : pct >= 60 ? 'warn' : 'ok'
  // Before the first request `used` is 0 but the breakdown is already estimated; scale bars to whichever is larger.
  const estimate = data ? data.breakdown.reduce((n, b) => n + b.tokens, 0) : 0
  const total = Math.max(data?.used ?? 0, estimate, 1)
  return (
    <div className="ctx" ref={root} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button type="button" className={`ctx-btn ${level}`} aria-label={`Context ${pct}% full${level === 'bad' ? ', nearly full' : level === 'warn' ? ', running low' : ''}`} aria-expanded={open} aria-haspopup={devMode ? undefined : 'dialog'} onClick={() => { if (devMode) openPanel(agentId, 'Context'); else setOpen((v) => !v) }}>
        <span className="ctx-ring" aria-hidden="true" style={{ '--pct': `${pct}%` } as CSSProperties} />
      </button>
      {data && !devMode && (open || hover) && (
        <div className="ctx-pop" role="dialog" aria-label="Context breakdown">
          <div className="ctx-head"><strong>Context {pct}% full</strong><span>{data.used ? `${data.used.toLocaleString()} / ${data.window.toLocaleString()} tokens` : `~${estimate.toLocaleString()} tokens before your first message`}</span></div>
          <ContextBreakdown breakdown={data.breakdown} total={total} />
          <div className="ctx-cached">Cached: {data.cachedPct}%</div>
          {level === 'bad' && <Button type="button" onClick={() => { setOpen(false); onNewChat() }} variant="primary" size="sm"><Icon name="newchat" /> Start fresh</Button>}
          <p className="ctx-note">Older tool results are cleared and long chats are compacted automatically.</p>
        </div>
      )}
    </div>
  )
}
