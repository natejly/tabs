import { formatRelative } from '../lib/format'
import { oldThreads, threadTitle, useThreads } from '../lib/threads'
import { useApp } from '../context'
import { openItem, openPanel } from '../lib/stage'
import type { ThreadInfo } from '@boathouse/protocol'
import type { MenuItem } from '../ui'
import { t } from '../../../shared/i18n'

/** The items behind the Bot's name pill: Start fresh, Bot settings, Details, and the Bot's old threads (read-only history). */
export function useChatItems(agentId: string, sessionId: string, onFresh: () => void, details = true, onTags?: (t: ThreadInfo) => void): MenuItem[] {
  const { agents, setEditor } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const threads = useThreads(agentId, sessionId)
  const old = oldThreads(threads)
  return [
    { label: t('Start fresh'), icon: 'newchat', onSelect: onFresh },
    ...(agent ? [{ label: t('Bot settings'), icon: 'edit' as const, onSelect: () => setEditor({ agent }) }] : []),
    ...(details ? [{ label: t('Details'), icon: 'info' as const, onSelect: () => openPanel(agentId, 'Details') }] : []), // the rail's pill opens Details by its name, so the menu there leaves it out
    ...(onTags ? [{ label: t('Tags…'), icon: 'tag' as const, onSelect: () => { const cur = threads?.find((t) => t.id === sessionId) ?? threads?.find((t) => t.main); if (cur) onTags(cur) } }] : []),
    ...(onTags && old.length ? [{ label: t('Tag a past thread'), icon: 'tag' as const, sub: old.slice(0, 30).map((t) => ({ label: `${threadTitle(t)}${t.tags?.length ? ` · ${t.tags.join(', ')}` : ''}`, onSelect: () => onTags(t) })) }] : []),
    ...(old.length ? [{
      label: t('Past threads'), icon: 'chat' as const, sub: old.slice(0, 30).map((t) => ({ label: `${threadTitle(t)} · ${formatRelative(t.lastActivityAt, Date.now())}`, onSelect: () => openItem({ kind: 'history', ref: t.id, botId: agentId, title: t.title }) })),
    }] : []),
  ]
}
