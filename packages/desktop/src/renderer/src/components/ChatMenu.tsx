import { useState } from 'react'
import { formatRelative } from '../lib/format'
import { oldThreads, threadTitle, useThreads } from '../lib/threads'
import { useApp } from '../context'
import { openItem, openPanel } from '../lib/stage'
import { ChatIdentity, ContextMenu, Tip, type MenuItem } from '../ui'
import { Icon } from './icons'

/** The items behind the chat's ⋯ button and its name pill: Start fresh, Bot settings, Details, and the Bot's old threads (read-only history). */
function useChatItems(agentId: string, sessionId: string, onFresh: () => void): MenuItem[] {
  const { agents, setEditor } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const old = oldThreads(useThreads(agentId, sessionId))
  return [
    { label: 'Start fresh', icon: 'newchat', onSelect: onFresh },
    ...(agent ? [{ label: 'Bot settings', icon: 'edit' as const, onSelect: () => setEditor({ agent }) }] : []),
    { label: 'Details', icon: 'info', onSelect: () => openPanel(agentId, 'Details') },
    ...(old.length ? [{
      label: 'Past threads', icon: 'chat' as const, sub: old.slice(0, 30).map((t) => ({ label: `${threadTitle(t)} · ${formatRelative(t.lastActivityAt, Date.now())}`, onSelect: () => openItem({ kind: 'history', ref: t.id, botId: agentId, title: t.title }) })),
    }] : []),
  ]
}

/** The chat header's ⋯ menu. */
export function ChatMenu({ agentId, sessionId, onFresh }: { agentId: string; sessionId: string; onFresh(): void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const items = useChatItems(agentId, sessionId, onFresh)
  return (
    <>
      <Tip label="More"><button type="button" className="btn ghost icon" data-testid="chat-menu" aria-label="Chat menu" aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.right - 200, y: r.bottom + 4 }) }}><Icon name="moreH" size={16} /></button></Tip>
      {at && <ContextMenu x={Math.max(8, at.x)} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}

/** The floating chat name: clicking it opens the same menu under the pill. */
export function ChatPill({ agent, status, label, sessionId, onFresh }: { agent: Parameters<typeof ChatIdentity>[0]['agent'] & { id: string }; status?: Parameters<typeof ChatIdentity>[0]['status']; label?: string; sessionId: string; onFresh(): void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const items = useChatItems(agent.id, sessionId, onFresh)
  return (
    <>
      <ChatIdentity agent={agent} status={status} label={label} open={!!at} onOpen={(r) => setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 4 })} />
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}
