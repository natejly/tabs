import { useEffect, useRef, useState, type FC, type ReactNode } from 'react'
import { useApp } from '../../context'
import { api } from '../../api'
import { dropPending, refreshPending, usePendingApprovals } from '../../lib/botApprovals'
import { showError } from '../../lib/toast'
import { Icon } from '../../components/icons'
import { Button, PopoverTrigger, useNow } from '../../ui'
import { waitingItems } from './waiting'
import { t } from '../../../../shared/i18n'
import './waiting.css'

/** In-place answer, same endpoint and action hash as the card. Only asks the server marked `inline` (not Touch ID, not forced) get the buttons; the rest need the card. */
async function answer(i: { id: string; actionHash: string }, r: 'allow-once' | 'deny') {
  dropPending(i.id)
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
      <h3 className="waiting-head">{t('Waiting for you')}</h3>
      {items.length === 0 ? <p className="hint">{t('Nothing is waiting for you.')}</p> : (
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
                  <Button size="sm" variant="primary" aria-label={`Approve for ${i.botName}: ${i.what}`} onClick={() => void answer(i, 'allow-once')}>{t('Approve')}</Button>
                  <Button size="sm" aria-label={`Not now for ${i.botName}: ${i.what}`} onClick={() => void answer(i, 'deny')}>{t('Not now')}</Button>
                </>}
                <Button size="sm" variant={i.inline ? 'ghost' : 'secondary'} aria-label={`Open ${i.botName}`} onClick={() => { close(); onOpen(i.botId) }}>{t('Open')}</Button>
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
    <PopoverTrigger label={t('Waiting for you')} side="right" align="end" className="waiting-panel" content={(close) => (
      <Held on={setHeld}><WaitingList items={items} close={close} onOpen={select} /></Held>
    )}>
      {(p) => (
        <Button {...p} variant="ghost" tip="Waiting for you" data-nav-item="" data-id="waiting" className="rail-waiting" aria-label={`Waiting for you, ${items.length}`}>
          <Icon name="bell" size={20} />
          <span className="rail-count" aria-hidden="true">{items.length}</span>
          <span className="rail-waiting-label">{t('Waiting for you')}</span>
        </Button>
      )}
    </PopoverTrigger>
  )
}

export const panels: Record<string, FC> = { bell: WaitingBell }
