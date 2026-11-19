import { useEffect, useRef } from 'react'
import type { Agent, Crew } from '@boathouse/protocol'
import { useApp } from '../context'
import { usePendingApprovals } from '../lib/botApprovals'
import { useLastReply } from '../lib/lastReply'
import { pillLine } from '../lib/fullPill'
import { botStyleOf } from '../lib/botColor'
import { railModel } from '../lib/rail'
import { Avatar, Button, CrewAvatar, Tooltip } from '../ui'

/** One Bot (or crew) on the dock: its character, a waiting count, and its status line as the tooltip. */
function DockTile({ agent, crew, on, open, onPick }: { agent?: Agent; crew?: Crew; on: boolean; open: boolean; onPick(): void }) {
  const { agents, activity } = useApp()
  const members = crew ? agents.filter((a) => crew.memberIds.includes(a.id)) : agent ? [agent] : []
  const ids = members.map((a) => a.id)
  const pending = usePendingApprovals().filter((p) => ids.includes(p.botId)).length
  const reply = useLastReply(agent?.id)
  const busy = members.find((a) => a.status === 'working' || a.status === 'thinking')
  const lead = members.find((a) => a.status === 'waiting') ?? busy ?? members[0]
  const root = useRef<HTMLButtonElement>(null)
  const seen = useRef({ reply: reply?.id, pending })
  // A new reply or approval while the chat is collapsed: one small bump (not under reduced motion).
  useEffect(() => {
    const s = seen.current
    const fresh = (reply?.id !== s.reply && !!reply) || pending > s.pending
    seen.current = { reply: reply?.id, pending }
    if (fresh && !open && !matchMedia('(prefers-reduced-motion: reduce)').matches) root.current?.animate([{ transform: 'translateX(0) scale(1)' }, { transform: 'translateX(-6px) scale(1.08)', offset: 0.35 }, { transform: 'translateX(0) scale(1)' }], { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [reply?.id, pending, open])
  if (!lead) return null
  const name = crew?.name ?? lead.name
  const line = pillLine({ status: crew ? lead.status : agent?.status, activity: activity[lead.id], reply: reply?.text, pending })
  const waiting = pending > 0 || lead.status === 'waiting'
  return (
    <Tooltip label={<><b>{name}</b> · <span className={line.shimmer ? 'shimmer' : undefined}>{line.text}</span></>} side="left">
      <Button ref={root} variant="ghost" className={`fd-tile bot-scope${on ? ' on' : ''}`} style={botStyleOf(lead)} data-id={crew?.id ?? agent?.id} data-on={on ? '' : undefined} data-testid={on ? 'full-pill' : undefined} aria-label={`${name}: ${line.text}`} aria-pressed={on && open} onClick={onPick}>
        <span className="fd-face">{crew ? <CrewAvatar members={members} size={32} /> : <Avatar agent={lead} size={32} />}{waiting && <span className="fd-count" data-testid={on ? 'full-pill-count' : undefined}>{pending || 1}</span>}</span>
      </Button>
    </Tooltip>
  )
}

/** Full screen: the chat collapses to this dock, a narrow tab on the Stage's right edge listing the Bots. Clicking one opens its floating chat beside the dock (Stage.tsx / stage.css `.cs-chat.strip`); clicking the open one folds it. */
export function FullDock({ open, onPick, onNew }: { open: boolean; onPick(id: string): void; onNew(): void }) {
  const { agents, crews, selectedId, unread } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const home = bots.find((a) => a.isMain) ?? bots[0]
  const m = railModel(agents.filter((a) => a !== home).map((a) => ({ ...a, isMain: false })), crews, { keep: selectedId, now: Date.now(), unread })
  const byId = new Map(agents.map((a) => [a.id, a]))
  const list = [...(home ? [home.id] : []), ...m.pinned, ...m.recent].map((id) => byId.get(id)).filter((a): a is Agent => !!a)
  return (
    <nav className="fd" data-testid="full-dock" aria-label="Bots">
      <div className="fd-panel">
        {list.map((a) => <DockTile key={a.id} agent={a} on={a.id === selectedId} open={open} onPick={() => onPick(a.id)} />)}
        {m.crews.map((t) => <DockTile key={t.crew.id} crew={t.crew} on={t.crew.id === selectedId} open={open} onPick={() => onPick(t.crew.id)} />)}
        <Button variant="ghost" size="sm" icon="plus" className="fd-new icon" aria-label="New Bot" tip="New Bot" onClick={onNew} />
      </div>
    </nav>
  )
}
