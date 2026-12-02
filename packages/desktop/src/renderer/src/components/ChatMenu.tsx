import { formatRelative } from '../lib/format'
import { oldThreads, threadTitle, useThreads } from '../lib/threads'
import { useApp } from '../context'
import { openItem, openPanel } from '../lib/stage'
import type { MenuItem } from '../ui'

/** The items behind the Bot's name pill: Start fresh, Bot settings, Details, and the Bot's old threads (read-only history). */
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
