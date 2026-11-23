import { useEffect, useRef, type FC } from 'react'
import { useApp } from '../../context'
import { usePendingApprovals } from '../../lib/botApprovals'
import { showToast } from '../../lib/toast'
import { Icon } from '../../components/icons'
import { Button, PopoverTrigger, useNow } from '../../ui'
import { freshAsks, waitingItems } from './waiting'
import './waiting.css'

/** Headless: a toast with Open when a Bot you are not looking at starts waiting for you. */
function WaitingToasts() {
  const pending = usePendingApprovals()
  const { agents, selectedId, view, select } = useApp()
  const seen = useRef<Set<string> | null>(null)
  const viewing = view === 'chat' ? selectedId : null
  useEffect(() => {
    const { next, toast } = freshAsks(pending, seen.current, viewing)
    seen.current = next
    for (const p of toast) {
      const bot = agents.find((a) => a.id === p.botId)
      if (!bot) continue
      showToast(`${bot.name} needs you: ${p.intent || p.title}`, { ms: 8000, action: { label: 'Open', run: () => select(bot.id) } })
    }
  }, [pending]) // eslint-disable-line react-hooks/exhaustive-deps -- only a change in the asks toasts; the Bot you view is read at that moment
  return null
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
              <Button size="sm" aria-label={`Open ${i.botName}`} onClick={() => { close(); select(i.botId) }}>Open</Button>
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
