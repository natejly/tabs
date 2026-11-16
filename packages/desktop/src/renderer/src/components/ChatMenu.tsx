import { useState } from 'react'
import { formatRelative } from '../lib/format'
import { oldThreads, threadTitle, useThreads } from '../lib/threads'
import { openTab } from '../lib/workbench'
import { ContextMenu, Tip, type MenuItem } from '../ui'
import { Icon } from './icons'

/** The chat header's ⋯ menu: Start fresh (a new topic, same chat), and the Bot's old threads (read-only history). */
export function ChatMenu({ agentId, sessionId, onFresh }: { agentId: string; sessionId: string; onFresh(): void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const old = oldThreads(useThreads(agentId, sessionId))
  const items: MenuItem[] = [
    { label: 'Start fresh', icon: 'newchat', onSelect: onFresh },
    ...(old.length ? [{
      label: 'Past threads', icon: 'chat' as const, sub: old.slice(0, 30).map((t) => ({ label: `${threadTitle(t)} · ${formatRelative(t.lastActivityAt, Date.now())}`, onSelect: () => openTab({ kind: 'history', ref: t.id, botId: agentId, title: t.title }) })),
    }] : []),
  ]
  return (
    <>
      <Tip label="More"><button type="button" className="btn ghost icon" data-testid="chat-menu" aria-label="Chat menu" aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.right - 200, y: r.bottom + 4 }) }}><Icon name="moreH" size={16} /></button></Tip>
      {at && <ContextMenu x={Math.max(8, at.x)} y={at.y} items={items} onClose={() => setAt(null)} />}
    </>
  )
}
