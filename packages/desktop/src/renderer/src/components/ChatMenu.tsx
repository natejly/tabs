import { useState } from 'react'
import { formatRelative } from '../lib/format'
import { oldThreads, threadTitle, useThreads } from '../lib/threads'
import { useApp } from '../context'
import { openItem, openPanel } from '../lib/stage'
import { ContextMenu, Tip, type MenuItem, Button } from '../ui'
import { Icon } from './icons'

/** The items behind the chat's ⋯ button and its name pill: Start fresh, Bot settings, Details, and the Bot's old threads (read-only history). */
export function useChatItems(agentId: string, sessionId: string, onFresh: () => void, details = true): MenuItem[] {
  const { agents, setEditor } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const old = oldThreads(useThreads(agentId, sessionId))
  return [
    { label: 'Start fresh', icon: 'newchat', onSelect: onFresh },
    ...(agent ? [{ label: 'Bot settings', icon: 'edit' as const, onSelect: () => setEditor({ agent }) }] : []),
    ...(details ? [{ label: 'Details', icon: 'info' as const, onSelect: () => openPanel(agentId, 'Details') }] : []), // the rail's pill opens Details by its name, so the menu there leaves it out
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
      <Tip label="More"><Button type="button" data-testid="chat-menu" aria-label="Chat menu" aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.right - 200, y: r.bottom + 4 }) }} variant="ghost" className="icon"><Icon name="moreH" size={16} /></Button></Tip>
      {at && <ContextMenu x={Math.max(8, at.x)} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}
