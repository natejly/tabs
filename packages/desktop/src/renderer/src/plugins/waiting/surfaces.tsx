import { useEffect, useRef, useState, type FC, type ReactNode } from 'react'
import { useApp } from '../../context'
import { api } from '../../api'
import { refreshPending, usePendingApprovals } from '../../lib/botApprovals'
import { toastedAsks } from '../../lib/askToast'
import { dismissToast, showError, showToast } from '../../lib/toast'
import { Icon } from '../../components/icons'
import { Button, PopoverTrigger, useNow } from '../../ui'
import { asksStillWaiting, freshAsks, waitingItems, waitingToast, WAITING_TOAST_MS } from './waiting'
import './waiting.css'

/** Headless: a toast with Open when a Bot you are not looking at starts waiting for you. */
function WaitingToasts() {
  const pending = usePendingApprovals()
  const { agents, selectedId, view, select } = useApp()
  const seen = useRef<Set<string> | null>(null)
  const viewing = view === 'chat' ? selectedId : null
  // Asks that arrive within a moment of each other are one toast ("3 Bots need you"), not a stack of five.
  const batch = useRef<{ botId: string; botName: string; what: string; approvalId: string }[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const flush = useRef(() => {})
  const group = useRef<{ id: string; at: number; asks: { botId: string; botName: string; what: string; approvalId: string }[] }>({ id: 'waiting-0', at: 0, asks: [] })
  flush.current = () => {
    const fresh = batch.current.splice(0).filter((a) => !toastedAsks.has(a.approvalId)) // the Stage's own toast for the same ask wins
    if (!fresh.length) return
    // A group toast still on screen is updated in place with the new total (same id), not followed by another one.
    const g = group.current, now = Date.now(), live = now - g.at < WAITING_TOAST_MS
    if (!live) { g.id = `waiting-${now}`; g.asks = [] }
    g.at = now
    g.asks = [...g.asks.filter((a) => !fresh.some((f) => f.botId === a.botId && f.what === a.what)), ...fresh]
    const asks = g.asks
    const parts = waitingToast(asks)
    const ids = new Set(asks.map((a) => a.botId))
    const action = ids.size === 1
      ? { label: 'Open', run: () => select(asks[0]!.botId) }
      : { label: 'Open list', run: () => document.querySelector<HTMLElement>('[data-id="waiting"]')?.click() }
    showToast(`${parts.title}: ${parts.description}`, { id: g.id, ms: WAITING_TOAST_MS, parts, action })
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  // Answered somewhere else, or the owner opened that Bot: the heads-up has done its job, take it down (the bell stays the cue).
  useEffect(() => {
    const g = group.current
    if (!g.asks.length || Date.now() - g.at >= WAITING_TOAST_MS) return
    g.asks = asksStillWaiting(g.asks, pending, viewing)
    if (!g.asks.length) dismissToast(g.id)
  }, [pending, viewing]) // eslint-disable-line react-hooks/exhaustive-deps -- group is a ref
  useEffect(() => {
    const { next, toast } = freshAsks(pending, seen.current, viewing)
    seen.current = next
    for (const p of toast) {
      const bot = agents.find((a) => a.id === p.botId)
      if (bot) batch.current.push({ botId: bot.id, botName: bot.name, what: (p.intent || p.title).trim(), approvalId: p.approvalId })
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

/** Reports while it is mounted, i.e. while the popover is open. */
function Held({ on, children }: { on: (v: boolean) => void; children: ReactNode }) {
  useEffect(() => { on(true); return () => on(false) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once per open
  return <>{children}</>
}

/** The open list. Answering leaves it open: focus goes to the next row (or the bell when none is left), never to <body>. */
function WaitingList({ items, close, onOpen }: { items: ReturnType<typeof waitingItems>; close: () => void; onOpen: (botId: string) => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const last = useRef(0)
  useEffect(() => {
    const p = panel.current
    if (!p || p.contains(document.activeElement)) return
    // The row that held focus is gone: the row now at its place, else the last one, else the bell.
    const rows = p.querySelectorAll<HTMLElement>('.waiting-row')
    const row = rows[Math.min(last.current, rows.length - 1)]
    ;(row?.querySelector<HTMLElement>('button') ?? document.querySelector<HTMLElement>('[data-id="waiting"]'))?.focus()
  }, [items])
  return (
    <div ref={panel} onFocusCapture={(e) => { const r = (e.target as HTMLElement).closest('.waiting-row'); if (r) last.current = [...r.parentElement!.children].indexOf(r) }}>
      <h3 className="waiting-head">Waiting for you</h3>
      {items.length === 0 ? <p className="hint">Nothing is waiting for you.</p> : (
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
                <Button size="sm" variant={i.inline ? 'ghost' : 'secondary'} aria-label={`Open ${i.botName}`} onClick={() => { close(); onOpen(i.botId) }}>Open</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The rail's "Waiting for you": a bell with a count (only while something waits) that opens the list. */
function WaitingBell() {
  const pending = usePendingApprovals()
  const { agents, select } = useApp()
  const now = useNow(30_000)
  const items = waitingItems(pending, agents, now)
  const [held, setHeld] = useState(false) // the list is open: the bell stays after the last answer, so focus has somewhere to go
  if (!items.length && !held) return null
  return (
    <PopoverTrigger label="Waiting for you" side="right" align="end" className="waiting-panel" content={(close) => (
      <Held on={setHeld}><WaitingList items={items} close={close} onOpen={select} /></Held>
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
