import { useEffect, useRef, type FC } from 'react'
import { useApp } from '../../context'
import { api } from '../../api'
import { refreshPending, usePendingApprovals } from '../../lib/botApprovals'
import { showError, showToast } from '../../lib/toast'
import { Icon } from '../../components/icons'
import { Button, PopoverTrigger, useNow } from '../../ui'
import { freshAsks, waitingItems, waitingToast } from './waiting'
import './waiting.css'

/** Headless: a toast with Open when a Bot you are not looking at starts waiting for you. */
function WaitingToasts() {
  const pending = usePendingApprovals()
  const { agents, selectedId, view, select } = useApp()
  const seen = useRef<Set<string> | null>(null)
  const viewing = view === 'chat' ? selectedId : null
  // Asks that arrive within a moment of each other are one toast ("3 Bots need you"), not a stack of five.
  const batch = useRef<{ botId: string; botName: string; what: string }[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const flush = useRef(() => {})
  const group = useRef<{ id: string; at: number; asks: { botId: string; botName: string; what: string }[] }>({ id: 'waiting-0', at: 0, asks: [] })
  flush.current = () => {
    const fresh = batch.current.splice(0)
    if (!fresh.length) return
    // A group toast still on screen is updated in place with the new total (same id), not followed by another one.
    const g = group.current, now = Date.now(), live = now - g.at < 8000
    if (!live) { g.id = `waiting-${now}`; g.asks = [] }
    g.at = now
    g.asks = [...g.asks.filter((a) => !fresh.some((f) => f.botId === a.botId && f.what === a.what)), ...fresh]
    const asks = g.asks
    const parts = waitingToast(asks)
    const ids = new Set(asks.map((a) => a.botId))
    const action = ids.size === 1
      ? { label: 'Open', run: () => select(asks[0]!.botId) }
      : { label: 'Open list', run: () => document.querySelector<HTMLElement>('[data-id="waiting"]')?.click() }
    showToast(`${parts.title}: ${parts.description}`, { id: g.id, ms: 8000, parts, action })
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    const { next, toast } = freshAsks(pending, seen.current, viewing)
    seen.current = next
    for (const p of toast) {
      const bot = agents.find((a) => a.id === p.botId)
      if (bot) batch.current.push({ botId: bot.id, botName: bot.name, what: (p.intent || p.title).trim() })
    }
    if (batch.current.length) { clearTimeout(timer.current); timer.current = setTimeout(() => flush.current(), 900) }
  }, [pending]) // eslint-disable-line react-hooks/exhaustive-deps -- only a change in the asks toasts; the Bot you view is read at that moment
  return null
}

/** In-place answer, same endpoint and action hash as the card. Only asks the server marked `inline` (not Touch ID, not forced) get the buttons; the rest need the card. */
async function answer(i: { id: string; actionHash: string }, r: 'allow-once' | 'deny') {
  try { await api.resolveApproval(i.id, r, i.actionHash) } catch { showError('Could not answer that. Open the chat to see why.') }
  refreshPending()
}

/** The rail's "Waiting for you": a bell with a count (only while something waits) that opens the list. */
function WaitingBell() {
  const pending = usePendingApprovals()
  const { agents, select } = useApp()
  const now = useNow(30_000)
  const items = waitingItems(pending, agents, now)
  if (!items.length) return null
  return (
    <PopoverTrigger label="Waiting for you" side="right" align="end" className="waiting-panel" content={(close) => (
      <>
        <h3 className="waiting-head">Waiting for you</h3>
        <ul className="waiting-list">
          {items.map((i) => (
            <li key={i.id} className="waiting-row">
              <div className="waiting-txt">
                <span className="item-title truncate">{i.botName}</span>
                <span className="hint waiting-what">{i.what}</span>
                <span className="hint tnum">{i.age}</span>
              </div>
              <div className="waiting-actions">
                {i.inline && <>
                  <Button size="sm" variant="primary" aria-label={`Approve for ${i.botName}: ${i.what}`} onClick={() => void answer(i, 'allow-once')}>Approve</Button>
                  <Button size="sm" aria-label={`Not now for ${i.botName}: ${i.what}`} onClick={() => void answer(i, 'deny')}>Not now</Button>
                </>}
                <Button size="sm" variant={i.inline ? 'ghost' : 'secondary'} aria-label={`Open ${i.botName}`} onClick={() => { close(); select(i.botId) }}>Open</Button>
              </div>
            </li>
          ))}
        </ul>
      </>
    )}>
      {(p) => (
        <Button {...p} variant="ghost" tip="Waiting for you" data-nav-item="" data-id="waiting" className="rail-waiting" aria-label={`Waiting for you, ${items.length}`}>
          <Icon name="bell" size={20} />
          <span className="rail-count" aria-hidden="true">{items.length}</span>
          <span className="rail-waiting-label">Waiting for you</span>
        </Button>
      )}
    </PopoverTrigger>
  )
}

export const panels: Record<string, FC> = { bell: WaitingBell, toasts: WaitingToasts }
