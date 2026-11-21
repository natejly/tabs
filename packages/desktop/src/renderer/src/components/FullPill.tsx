import { useEffect, useRef, type CSSProperties } from 'react'
import { useApp } from '../context'
import { usePendingApprovals } from '../lib/botApprovals'
import { useLastReply } from '../lib/lastReply'
import { pillLine } from '../lib/fullPill'
import { HOVER_OPEN_MS } from '../lib/dockChat'
import { botStyleOf } from '../lib/botColor'
import { Avatar, Button, CrewAvatar, Tooltip } from '../ui'

/** Full screen: the chat collapses to this tab on the Stage's right edge: the selected Bot (or crew) with a waiting count or a status dot; the full status is its label and tooltip. Hover (after 120ms), click or ⌘J open the real chat as a floating window beside it (Stage.tsx / stage.css `.cs-chat.strip`). */
export function FullPill({ open, onOpen, onClick, style }: { style?: CSSProperties; open: boolean; onOpen(by: 'hover'): void; onClick(): void }) {
  const { selected: agent, selectedCrew: crew, agents, activity } = useApp()
  const members = crew ? agents.filter((a) => crew.memberIds.includes(a.id)) : agent ? [agent] : []
  const ids = members.map((a) => a.id)
  const pending = usePendingApprovals().filter((p) => ids.includes(p.botId)).length
  const reply = useLastReply(agent?.id)
  const busy = members.find((a) => a.status === 'working' || a.status === 'thinking')
  const lead = members.find((a) => a.status === 'waiting') ?? busy ?? members[0]
  const root = useRef<HTMLButtonElement>(null)
  const seen = useRef({ reply: reply?.id, pending })
  // A new reply or approval while collapsed: one small bump (not under reduced motion).
  useEffect(() => {
    const s = seen.current
    const fresh = (reply?.id !== s.reply && !!reply) || pending > s.pending
    seen.current = { reply: reply?.id, pending }
    if (fresh && !open && !matchMedia('(prefers-reduced-motion: reduce)').matches) root.current?.animate([{ transform: 'translateX(0) scale(1)' }, { transform: 'translateX(-6px) scale(1.08)', offset: 0.35 }, { transform: 'translateX(0) scale(1)' }], { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [reply?.id, pending, open])
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const armed = useRef(true) // a tab that reappears under a parked pointer (after Esc or an outside press) does not hover-open again until the pointer has left it
  useEffect(() => { clearTimeout(wait.current); wait.current = undefined; if (open) return; armed.current = false; const t = setTimeout(() => { armed.current = !root.current?.matches(':hover') }, 80); return () => clearTimeout(t) }, [open])
  useEffect(() => () => clearTimeout(wait.current), [])
  if (!lead) return null
  const name = crew?.name ?? lead.name
  const line = pillLine({ status: crew ? lead.status : agent?.status, activity: activity[lead.id], reply: reply?.text, pending })
  const waiting = pending > 0 || lead.status === 'waiting'
  return (
    <nav className="fd" aria-label="Chat" style={style} data-testid="full-dock">
      <Tooltip label={`${name}: ${line.text}`} side="left" delay={open ? 3_600_000 : 400}><Button ref={root} variant="ghost" className={`fd-tile bot-scope${open ? ' on' : ''}`} style={botStyleOf(lead)} data-testid="full-pill" aria-label={`${name}: ${line.text}. ${open ? 'Close' : 'Open'} chat`} aria-expanded={open}
        onPointerDown={() => { clearTimeout(wait.current); wait.current = undefined }}
        onClick={() => { clearTimeout(wait.current); wait.current = undefined; onClick() }}
        onPointerOver={(e) => { if (wait.current === undefined && e.pointerType === 'mouse' && e.buttons === 0 && !open && armed.current) wait.current = setTimeout(() => { wait.current = undefined; onOpen('hover') }, HOVER_OPEN_MS) }}
        onPointerOut={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) { armed.current = true; clearTimeout(wait.current); wait.current = undefined } }}>
        <span className="fd-face">{crew ? <CrewAvatar members={members} size={32} /> : <Avatar agent={lead} size={32} />}{waiting ? <span className="fd-count" data-testid="full-pill-count">{pending || 1}</span> : <span className={`dot fd-dot ${lead.status}`} data-testid="full-pill-dot" />}</span>
      </Button></Tooltip>
    </nav>
  )
}
