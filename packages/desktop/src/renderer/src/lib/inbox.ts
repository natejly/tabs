import type { InboxItem, SseChannelMap } from '@boathouse/protocol'

const NEEDS_YOU = new Set<InboxItem['kind']>(['approval', 'question', 'held'])

/** Apply one `inbox` SSE message; the list stays newest first. */
export function applyInbox(list: InboxItem[], m: SseChannelMap['inbox']): InboxItem[] {
  if (m.type === 'remove') return list.filter((i) => i.id !== m.id)
  return [m.item, ...list.filter((i) => i.id !== m.item.id)].sort((a, b) => b.createdAt - a.createdAt)
}

export const unreadCount = (list: InboxItem[]): number => list.filter((i) => !i.archived && !i.read).length

/** The bell's number: unread items that need the owner (approval/question/held), not results or files. */
export const needsYouUnread = (list: InboxItem[]): number => list.filter((i) => !i.archived && !i.read && NEEDS_YOU.has(i.kind)).length

/** Approvals still waiting on the owner (resolved ones are retracted by the server), read or not. */
export const pendingApprovals = (list: InboxItem[]): InboxItem[] => list.filter((i) => i.kind === 'approval' && !i.archived && i.actionable)

/** A Bot row shows the "needs you" mark: status waiting, or a pending approval in the inbox. */
export const botNeedsYou = (agent: { id: string; status: string }, list: InboxItem[]): boolean =>
  agent.status === 'waiting' || pendingApprovals(list).some((i) => i.agentId === agent.id)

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

/** Row title with the Bot named in text ("Wren: Run a command?"); an unknown Bot reads "Bot". */
export const inboxRowTitle = (item: Pick<InboxItem, 'agentId' | 'title'>, agents: { id: string; name: string }[]): string =>
  `${agents.find((a) => a.id === item.agentId)?.name ?? 'Bot'}: ${item.title}`

/** Rows whose fix text must never be clipped: the action is in the summary. */
export const showsFullSummary = (item: Pick<InboxItem, 'id'>): boolean => item.id.startsWith('classifier_unavailable:')

/**
 * Summary line. Rows stored before the check reported its cause always said "Add an OpenAI key", whatever failed; that blanket advice
 * is replaced by a neutral line. A summary that names the cause (including a missing key) is shown as given.
 */
export function inboxRowSummary(item: Pick<InboxItem, 'id' | 'summary'>): string {
  return showsFullSummary(item) ? item.summary.replace(/ ?Add an OpenAI key in Settings to turn the check on\.$/, ' The check itself failed, so nothing was auto-approved.') : item.summary
}

/** `chat/<agentId>?entry=<entryId>` */
export function parseHref(href: string): { agentId: string; entryId?: string } | null {
  const m = /^chat\/([^?]+)(?:\?entry=(.+))?$/.exec(href)
  return m ? { agentId: m[1]!, ...(m[2] ? { entryId: m[2] } : {}) } : null
}
