import { useState } from 'react'
import type { Agent, AgentStatus, Crew, ThreadInfo } from '@boathouse/protocol'
import { api } from '../api'
import { setThreads, threadsOf, threadTitle } from '../lib/threads'
import { TagsDialog } from './TagsDialog'
import { openPanel } from '../lib/stage'
import { ChatIdentity, ContextMenu, CrewAvatar, type MenuItem } from '../ui'
import { useChatItems } from './ChatMenu'
import { CrewSettings } from './CrewSettings'
import { t } from '../../../shared/i18n'

type Props = { /** Rows at the top of the menu (the rail adds Ask and Hand off for a web tab). */ extra?: MenuItem[]; agent?: Agent; crew?: Crew; members?: Agent[]; sessionId?: string; label?: string; status?: AgentStatus; onFresh?(): void; /** Click does this (the rail: Details, or the chat in Full); the menu is on right-click and ArrowDown. */ onShow?(): void; shows?: 'Chat' | 'Details' }

/**
 * The chat's name as a button that opens its menu: Start fresh, Bot settings and Details for a Bot; Members and Crew settings for a crew.
 * Standalone (takes the selected Bot or crew), so any header can host it unchanged; the host restyles `.chat-id`.
 */
export function BotPillMenu(p: Props) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const toggle = (r: DOMRect) => setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 4 })
  if (p.crew) return <CrewPill onShow={p.onShow} shows={p.shows} crew={p.crew} members={p.members ?? []} at={at} toggle={toggle} close={() => setAt(null)} />
  if (!p.agent) return null
  return <BotPill extra={p.extra} onShow={p.onShow} shows={p.shows} agent={p.agent} sessionId={p.sessionId ?? ''} label={p.label} status={p.status} onFresh={p.onFresh ?? (() => {})} at={at} toggle={toggle} close={() => setAt(null)} />
}

type Host = { at: { x: number; y: number } | null; toggle(r: DOMRect): void; close(): void }

function BotPill({ extra, agent, sessionId, label, status, onFresh, onShow, shows, at, toggle, close }: Host & { extra?: MenuItem[]; onShow?(): void; shows?: 'Chat' | 'Details'; agent: Agent; sessionId: string; label?: string; status?: AgentStatus; onFresh(): void }) {
  const [tagging, setTagging] = useState<ThreadInfo | null>(null)
  const base = useChatItems(agent.id, sessionId, onFresh, true, setTagging)
  const items: MenuItem[] = extra?.length ? [...extra, 'sep', ...base] : base
  return (
    <>
      <ChatIdentity agent={agent} status={status} label={label} open={!!at} onOpen={toggle} onShow={onShow} shows={shows} />
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={close} />}
      {tagging && <TagsDialog title={`Tags for "${threadTitle(tagging)}"`} initial={tagging.tags ?? []} onClose={() => setTagging(null)} run={(t) => api.threadTags(agent.id, tagging.id, t).then((i) => setThreads(agent.id, threadsOf(agent.id).map((x) => (x.id === i.id ? i : x))))} />}
    </>
  )
}

function CrewPill({ crew, members, onShow, shows = 'Details', at, toggle, close }: Host & { onShow?(): void; shows?: 'Chat' | 'Details'; crew: Crew; members: Agent[] }) {
  const [settings, setSettings] = useState(false)
  const count = `${members.length} ${members.length === 1 ? 'Bot' : 'Bots'}`
  const items: MenuItem[] = [
    { label: t('Members'), icon: 'usersGroup', onSelect: () => openPanel(crew.id, 'Details') },
    { label: t('Crew settings'), icon: 'settings', onSelect: () => setSettings(true) },
  ]
  return (
    <>
      <button type="button" className="chat-id" data-testid="chat-identity" aria-label={`${crew.name}, ${count}${onShow ? ` — ${shows.toLowerCase()}` : ''}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => (onShow ? onShow() : toggle(e.currentTarget.getBoundingClientRect()))}
        {...(onShow ? { onContextMenu: (e: React.MouseEvent<HTMLElement>) => { e.preventDefault(); toggle(e.currentTarget.getBoundingClientRect()) }, onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'ArrowDown') { e.preventDefault(); toggle(e.currentTarget.getBoundingClientRect()) } } } : {})}>
        <CrewAvatar members={members} size={24} />
        <span className="chat-id-name truncate">{crew.name}</span>
        <span className="chat-id-sub">{count}</span>
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={close} />}
      {settings && <CrewSettings id={crew.id} onClose={() => setSettings(false)} />}
    </>
  )
}
