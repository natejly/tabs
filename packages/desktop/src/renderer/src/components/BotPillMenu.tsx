import { useState } from 'react'
import type { Agent, AgentStatus, Crew } from '@boathouse/protocol'
import { openPanel } from '../lib/stage'
import { ChatIdentity, ContextMenu, CrewAvatar, type MenuItem } from '../ui'
import { useChatItems } from './ChatMenu'
import { CrewSettings } from './CrewSettings'

type Props = { agent?: Agent; crew?: Crew; members?: Agent[]; sessionId?: string; label?: string; status?: AgentStatus; onFresh?(): void }

/**
 * The chat's name as a button that opens its menu: Start fresh, Bot settings and Details for a Bot; Members and Crew settings for a crew.
 * Standalone (takes the selected Bot or crew), so any header can host it unchanged; the host restyles `.chat-id`.
 */
export function BotPillMenu(p: Props) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const toggle = (r: DOMRect) => setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 4 })
  if (p.crew) return <CrewPill crew={p.crew} members={p.members ?? []} at={at} toggle={toggle} close={() => setAt(null)} />
  if (!p.agent) return null
  return <BotPill agent={p.agent} sessionId={p.sessionId ?? ''} label={p.label} status={p.status} onFresh={p.onFresh ?? (() => {})} at={at} toggle={toggle} close={() => setAt(null)} />
}

type Host = { at: { x: number; y: number } | null; toggle(r: DOMRect): void; close(): void }

function BotPill({ agent, sessionId, label, status, onFresh, at, toggle, close }: Host & { agent: Agent; sessionId: string; label?: string; status?: AgentStatus; onFresh(): void }) {
  const items = useChatItems(agent.id, sessionId, onFresh)
  return (
    <>
      <ChatIdentity agent={agent} status={status} label={label} open={!!at} onOpen={toggle} />
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={close} />}
    </>
  )
}

function CrewPill({ crew, members, at, toggle, close }: Host & { crew: Crew; members: Agent[] }) {
  const [settings, setSettings] = useState(false)
  const count = `${members.length} ${members.length === 1 ? 'Bot' : 'Bots'}`
  const items: MenuItem[] = [
    { label: 'Members', icon: 'usersGroup', onSelect: () => openPanel(crew.id, 'Details') },
    { label: 'Crew settings', icon: 'settings', onSelect: () => setSettings(true) },
  ]
  return (
    <>
      <button type="button" className="chat-id" data-testid="chat-identity" aria-label={`${crew.name}, ${count}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => toggle(e.currentTarget.getBoundingClientRect())}>
        <CrewAvatar members={members} size={24} />
        <span className="chat-id-name truncate">{crew.name}</span>
        <span className="chat-id-sub">{count}</span>
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={close} />}
      {settings && <CrewSettings id={crew.id} onClose={() => setSettings(false)} />}
    </>
  )
}
