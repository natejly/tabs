import type { Agent, PendingApproval } from '@boathouse/protocol'
import { formatRelative } from '../../lib/format'

/** One thing that needs the owner, for the "Waiting for you" list. */
export interface WaitingItem { id: string; botId: string; botName: string; what: string; age: string; createdAt: number }

/** Oldest first: the thing that has waited longest is the one to answer first. Asks from Bots that no longer exist are dropped. */
export function waitingItems(pending: readonly PendingApproval[], agents: readonly Pick<Agent, 'id' | 'name'>[], now: number): WaitingItem[] {
  const name = new Map(agents.map((a) => [a.id, a.name]))
  return pending
    .filter((p) => name.has(p.botId))
    .map((p) => ({ id: p.approvalId, botId: p.botId, botName: name.get(p.botId)!, what: (p.intent || p.title || p.summary || 'Wants to do something').trim(), age: formatRelative(p.createdAt, now), createdAt: p.createdAt }))
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** Asks to toast: new since `seen`, from a Bot the owner is not looking at. The first call (`seen` null) only records, so opening the app does not toast old asks. */
export function freshAsks(pending: readonly PendingApproval[], seen: Set<string> | null, viewing: string | null): { next: Set<string>; toast: PendingApproval[] } {
  const next = new Set(pending.map((p) => p.approvalId))
  if (!seen) return { next, toast: [] }
  return { next, toast: pending.filter((p) => !seen.has(p.approvalId) && p.botId !== viewing) }
}

/** The Details empty state. A Bot that is waiting on the owner is not "nothing running". */
export const emptyCopy = (needsYou: boolean): { title: string; desc: string } =>
  needsYou
    ? { title: 'Waiting for you', desc: 'This Bot needs your answer in the chat before it can go on.' }
    : { title: 'Nothing running', desc: 'Plans, background work and routines for this Bot show up here.' }
