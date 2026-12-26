import type { ContextResponse } from '@boathouse/protocol'
import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { openPanel } from '../lib/stage'
import { Icon } from './icons'
import { Button } from '../ui'
import { ctxLevel } from '../lib/contextRing'
import { ContextRing } from './ContextRing'
import type { ComposerCtl } from './ComposerModel'
import { t, localeTag } from '../../../shared/i18n'

const k = (n: number) => `${n < 10_000 ? (n / 1000).toFixed(1) : Math.round(n / 1000)}k`

/** Per-category token bars, scaled to `total`. Shared by the Bot's popover and the coding Details panel. */
export function ContextBreakdown({ breakdown, total }: { breakdown: { label: string; tokens: number; kind?: 'buffer' | 'free' }[]; total: number }) {
  return (
    <ul className="ctx-list">
      {breakdown.map((b) => b.kind ? (
        <li key={b.label} className="ctx-rest" data-kind={b.kind}><span>{b.label}</span><span className="num">{k(b.tokens)}</span></li>
      ) : (
        <li key={b.label}>
          <span>{b.label}</span><span className="num">{k(b.tokens)}</span>
          <span className="ctx-track sm" aria-hidden="true"><span style={{ width: `${Math.min(100, (b.tokens / Math.max(total, 1)) * 100)}%` }} /></span>
        </li>
      ))}
    </ul>
  )
}

/** How full the Bot's context is. Hidden when the server can't tell (older server, fetch failure). */
export function ContextBar({ agentId, tick, onNewChat, quiet, ctl }: { agentId: string; tick: number; onNewChat(): void; /** The simple message box: no dial until the context runs low (or the + menu opens it). */ quiet?: boolean; ctl?: MutableRefObject<ComposerCtl | null> }) {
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
  const level = ctxLevel(pct)
  // Before the first request `used` is 0 but the breakdown is already estimated; scale bars to whichever is larger.
  const estimate = data ? data.breakdown.reduce((n, b) => n + b.tokens, 0) : 0
  const total = Math.max(data?.used ?? 0, estimate, 1)
  const press = () => { if (devMode) openPanel(agentId, 'Context'); else setOpen((v) => !v) }
  if (ctl) ctl.current = { label: data ? t('{pct}% full', { pct }) : t('not measured yet'), open: press }
  if (quiet && level === 'ok' && !open) return null
  return (
    <ContextRing ref={root} pct={pct} tip={devMode || !data ? t('Context {pct}% full', { pct }) : undefined} expanded={open} popup={devMode ? undefined : 'dialog'} onPress={press} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {data && !devMode && (open || hover) && (
        <div className="ctx-pop g-surface" role="dialog" aria-label={t('Context breakdown')}>
          <div className="ctx-head"><strong>{t('Context {pct}% full', { pct })}</strong><span>{data.used ? `${data.used.toLocaleString(localeTag())} / ${data.window.toLocaleString(localeTag())} tokens` : `~${estimate.toLocaleString(localeTag())} tokens before your first message`}</span></div>
          <ContextBreakdown breakdown={data.breakdown} total={total} />
          <div className="ctx-cached">{t('Cached: {cachedPct}%', { cachedPct: data.cachedPct })}</div>
          {level === 'bad' && <Button type="button" onClick={() => { setOpen(false); onNewChat() }} variant="primary" size="sm"><Icon name="newchat" /> {t('Start fresh')}</Button>}
          <p className="ctx-note">{t('Older tool results are cleared and long chats are compacted automatically.')}</p>
        </div>
      )}
    </ContextRing>
  )
}
