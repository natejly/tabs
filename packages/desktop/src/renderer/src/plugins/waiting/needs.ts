import type { Agent } from '@boathouse/protocol'
import { api } from '../../api'
import { addNeedsSource, type Stop } from '../../lib/needsNext'

export interface BotNeeds { agents: readonly Agent[]; unread: ReadonlySet<string>; select(id: string): void; openHref(href: string): void }
/** Bots waiting on the owner (an approval card, a question) or with an unread reply. */
export const addBotNeeds = (now: () => BotNeeds): (() => void) => addNeedsSource(async () => {
  const pending = await api.pendingApprovals().catch(() => [])
  const { agents, unread, select, openHref } = now()
  const live = agents.filter((a) => !a.archived)
  const asked = pending.filter((p) => live.some((a) => a.id === p.botId))
  return [
    ...asked.map((p): Stop => ({ key: `approval:${p.approvalId}`, rank: 0, at: p.createdAt, open: () => openHref(p.href) })),
    ...live.flatMap((a): Stop[] => {
      const waits = a.status === 'waiting' && !asked.some((p) => p.botId === a.id)
      return waits || unread.has(a.id) ? [{ key: `bot:${a.id}`, rank: waits ? 0 : 1, at: a.lastActiveAt ?? a.createdAt, open: () => select(a.id) }] : []
    }),
  ]
})
