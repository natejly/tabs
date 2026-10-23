import type { InboxItem, SseChannelMap } from '@boathouse/protocol'

const NEEDS_YOU = new Set<InboxItem['kind']>(['approval', 'question', 'held'])

/** Apply one `inbox` SSE message; the list stays newest first. */
export function applyInbox(list: InboxItem[], m: SseChannelMap['inbox']): InboxItem[] {
  if (m.type === 'remove') return list.filter((i) => i.id !== m.id)
  return [m.item, ...list.filter((i) => i.id !== m.item.id)].sort((a, b) => b.createdAt - a.createdAt)
}

export const unreadCount = (list: InboxItem[]): number => list.filter((i) => !i.archived && !i.read).length

export function splitSections(list: InboxItem[]): { title: string; items: InboxItem[] }[] {
  return [
    { title: 'Needs you', items: list.filter((i) => NEEDS_YOU.has(i.kind)) },
    { title: 'Results', items: list.filter((i) => i.kind === 'result' || i.kind === 'info') },
    { title: 'Files', items: list.filter((i) => i.kind === 'file') },
  ].filter((s) => s.items.length > 0)
}

export const filterInbox = (list: InboxItem[], f: { agentId?: string; crewId?: string; archived?: boolean }): InboxItem[] =>
  list.filter((i) => (f.archived || !i.archived) && (!f.agentId || i.agentId === f.agentId) && (!f.crewId || i.crewId === f.crewId))

export const inboxCrews = (list: InboxItem[]): string[] => [...new Set(list.flatMap((i) => (i.crewId ? [i.crewId] : [])))].sort()

/** `chat/<agentId>?entry=<entryId>` */
export function parseHref(href: string): { agentId: string; entryId?: string } | null {
  const m = /^chat\/([^?]+)(?:\?entry=(.+))?$/.exec(href)
  return m ? { agentId: m[1]!, ...(m[2] ? { entryId: m[2] } : {}) } : null
}
