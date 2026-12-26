import { useEffect, useRef, useState, type FC } from 'react'
import { on } from '../../lib/bus'
import { useApp } from '../../context'
import { api } from '../../api'
import { dropPending, refreshPending, usePendingApprovals } from '../../lib/botApprovals'
import { showError } from '../../lib/toast'
import { Button, Dialog, useNow } from '../../ui'
import { waitingItems } from './waiting'
import { addBotNeeds } from './needs'
import { t } from '../../../../shared/i18n'
import './waiting.css'

/** In-place answer, same endpoint and action hash as the card. Only asks the server marked `inline` (not Touch ID, not forced) get the buttons; the rest need the card. */
async function answer(i: { id: string; actionHash: string }, r: 'allow-once' | 'deny') {
  dropPending(i.id)
  try { await api.resolveApproval(i.id, r, i.actionHash) } catch { showError('Could not answer that. Open the chat to see why.') }
  refreshPending()
}

/** The open list. Answering leaves it open: focus goes to the next row (or stays in the dialog when none is left), never to <body>. */
function WaitingList({ items, close, onOpen }: { items: ReturnType<typeof waitingItems>; close: () => void; onOpen: (botId: string) => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const last = useRef(0)
  useEffect(() => {
    const p = panel.current
    if (!p || p.contains(document.activeElement)) return
    // The row that held focus is gone: the row now at its place, else the last one.
    const rows = p.querySelectorAll<HTMLElement>('.waiting-row')
    const row = rows[Math.min(last.current, rows.length - 1)]
    row?.querySelector<HTMLElement>('button')?.focus()
  }, [items])
  return (
    <div ref={panel} onFocusCapture={(e) => { const r = (e.target as HTMLElement).closest('.waiting-row'); if (r) last.current = [...r.parentElement!.children].indexOf(r) }}>
      {items.length === 0 ? <p className="hint">{t('Nothing is waiting for you.')}</p> : (
        <ul className="waiting-list">
          {items.map((i) => (
            <li key={i.id} className="waiting-row">
              <div className="waiting-txt">
                <span className="item-title truncate">{i.botName}</span>
                <span className={`hint waiting-what${i.inline ? '' : ' cut'}`}>{i.what}</span>
                {i.detail && <span className={`mono waiting-detail${i.inline ? '' : ' cut'}`}>{i.detail}</span>}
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

/** "Waiting for you": the list in a dialog. Its door is Window > Waiting for You (the 'open-waiting' event; the rail foot no longer holds a bell). Bot tiles keep their own count marks and the Dock icon the total. */
function WaitingHost() {
  const [open, setOpen] = useState(false)
  const pending = usePendingApprovals()
  const { agents, select, unread, openHref } = useApp()
  const needs = useRef({ agents, unread, select, openHref })
  needs.current = { agents, unread, select, openHref }
  useEffect(() => addBotNeeds(() => needs.current), [])
  const now = useNow(30_000)
  useEffect(() => on('open-waiting', () => setOpen(true)), [])
  if (!open) return null
  return (
    <Dialog title={t('Waiting for you')} size="md" onClose={() => setOpen(false)}>
      <WaitingList items={waitingItems(pending, agents, now)} close={() => setOpen(false)} onOpen={select} />
    </Dialog>
  )
}

export const panels: Record<string, FC> = { host: WaitingHost }
