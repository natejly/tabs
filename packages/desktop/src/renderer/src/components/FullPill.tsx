import { useEffect, useRef } from 'react'
import { useApp } from '../context'
import { usePendingApprovals } from '../lib/botApprovals'
import { useLastReply } from '../lib/lastReply'
import { pillLine } from '../lib/fullPill'
import { botStyleOf } from '../lib/botColor'
import { useDrag } from '../lib/useDrag'
import { Avatar, Button, CrewAvatar } from '../ui'

/** Full screen: the chat collapses to this pill, bottom-centre over the Stage. Hover (after 120ms), click or ⌘J open the real chat as a floating window (Stage.tsx / stage.css `.cs-chat.strip`). */
export function FullPill({ open, onOpen }: { open: boolean; onOpen(by: 'hover' | 'click'): void }) {
  const { selected: agent, selectedCrew: crew, agents, activity } = useApp()
  const members = crew ? agents.filter((a) => crew.memberIds.includes(a.id)) : agent ? [agent] : []
  const ids = members.map((a) => a.id)
  const pending = usePendingApprovals().filter((p) => ids.includes(p.botId)).length
  const reply = useLastReply(agent?.id)
  const busy = members.find((a) => a.status === 'working' || a.status === 'thinking')
  const lead = members.find((a) => a.status === 'waiting') ?? busy ?? members[0]
  const root = useRef<HTMLButtonElement>(null)
  const drag = useDrag('boathouse.pillPos', root) // drag it anywhere over the Stage; a drag is not a click
  const seen = useRef({ reply: reply?.id, pending })
  // A new reply or approval while collapsed: one small bump (not under reduced motion).
  useEffect(() => {
    const s = seen.current
    const fresh = (reply?.id !== s.reply && !!reply) || pending > s.pending
    seen.current = { reply: reply?.id, pending }
    if (fresh && !open && !matchMedia('(prefers-reduced-motion: reduce)').matches) root.current?.animate([{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-6px) scale(1.04)', offset: 0.35 }, { transform: 'translateY(0) scale(1)' }], { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [reply?.id, pending, open])
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dropped = useRef(0) // releasing a drag re-fires pointerover on the pill: that is not an intent to open
  const armed = useRef(true) // a pill that reappears under a parked pointer (after Esc or an outside press) does not hover-open again until the pointer has left it
  useEffect(() => { clearTimeout(wait.current); wait.current = undefined; if (open) return; armed.current = false; const t = setTimeout(() => { armed.current = !root.current?.matches(':hover') }, 80); return () => clearTimeout(t) }, [open])
  useEffect(() => () => clearTimeout(wait.current), [])
  if (!lead) return null
  const name = crew?.name ?? lead.name
  const line = pillLine({ status: crew ? lead.status : agent?.status, activity: activity[lead.id], reply: reply?.text, pending })
  const waiting = pending > 0 || lead.status === 'waiting'
  return (
    <Button ref={root} variant="ghost" className={`fp bot-scope${open ? ' open' : ''}`} style={{ ...botStyleOf(lead), translate: `${drag.off.x}px ${drag.off.y}px` }} data-testid="full-pill" aria-label={`${name}: ${line.text}. Open chat`} aria-expanded={open} tabIndex={open ? -1 : 0} {...drag.bind} onPointerUp={(e) => { if (drag.moved.current) dropped.current = Date.now(); drag.bind.onPointerUp(e) }} onPointerDown={(e) => { clearTimeout(wait.current); wait.current = undefined; drag.bind.onPointerDown(e) }} onClick={() => { if (drag.moved.current) return; clearTimeout(wait.current); wait.current = undefined; onOpen('click') }}
      onPointerOver={(e) => { if (wait.current === undefined && e.pointerType === 'mouse' && e.buttons === 0 && !open && armed.current && Date.now() - dropped.current > 500) wait.current = setTimeout(() => { wait.current = undefined; onOpen('hover') }, 120) }}
      onPointerOut={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) { armed.current = true; clearTimeout(wait.current); wait.current = undefined } }}>
      <span className="fp-face">{crew ? <CrewAvatar members={members} size={28} /> : <Avatar agent={lead} size={28} />}{waiting && <span className="fp-count" data-testid="full-pill-count">{pending || 1}</span>}</span>
      <span className="fp-text"><span className="fp-name truncate">{name}</span><span className={`fp-line truncate${line.shimmer ? ' shimmer' : ''}`}>{line.text}</span></span>
    </Button>
  )
}
