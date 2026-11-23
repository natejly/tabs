import type { Agent, PendingApproval } from '@boathouse/protocol'
import { formatRelative } from '../../lib/format'

/** One thing that needs the owner, for the "Waiting for you" list. */
export interface WaitingItem { id: string; botId: string; botName: string; what: string; age: string; createdAt: number; /** The server judged this safe to answer without reading the card (not Touch ID, not forced). */ inline: boolean; actionHash: string }

/** Oldest first: the thing that has waited longest is the one to answer first. Asks from Bots that no longer exist are dropped. */
export function waitingItems(pending: readonly PendingApproval[], agents: readonly Pick<Agent, 'id' | 'name'>[], now: number): WaitingItem[] {
  const name = new Map(agents.map((a) => [a.id, a.name]))
  return pending
    .filter((p) => name.has(p.botId))
    .map((p) => ({ id: p.approvalId, botId: p.botId, botName: name.get(p.botId)!, what: (p.intent || p.title || p.summary || 'Wants to do something').trim(), age: formatRelative(p.createdAt, now), createdAt: p.createdAt, inline: p.inline, actionHash: p.actionHash }))
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** Asks to toast: new since `seen`, from a Bot the owner is not looking at. The first call (`seen` null) only records, so opening the app does not toast old asks. */
export function freshAsks(pending: readonly PendingApproval[], seen: Set<string> | null, viewing: string | null): { next: Set<string>; toast: PendingApproval[] } {
  const next = new Set(pending.map((p) => p.approvalId))
  if (!seen) return { next, toast: [] }
  return { next, toast: pending.filter((p) => !seen.has(p.approvalId) && p.botId !== viewing) }
}

/** A waiting toast is a heads-up: it times out into the bell. */
export const WAITING_TOAST_MS = 6000

/** The asks a showing toast is still about: still pending, and not from the Bot the owner has since opened. None left: the toast comes down (answered or opened). */
export function asksStillWaiting<T extends { botId: string; what: string }>(asks: readonly T[], pending: readonly PendingApproval[], viewing: string | null): T[] {
  return asks.filter((a) => a.botId !== viewing && pending.some((p) => p.botId === a.botId && (p.intent || p.title).trim() === a.what))
}

/** One toast for asks that arrived together: a single ask names its Bot and what it wants; several become "3 Bots need you" with the Bot names under it. */
export function waitingToast(asks: readonly { botName: string; what: string }[]): { title: string; description: string } {
  if (asks.length === 1) return { title: `${asks[0]!.botName} needs you`, description: asks[0]!.what }
  const names = [...new Set(asks.map((a) => a.botName))]
  if (names.length === 1) return { title: `${names[0]} needs you`, description: `${asks.length} things to approve` }
  const shown =names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '')
  return { title: `${names.length} Bots need you`, description: shown }
}

/** The Details empty state. A Bot that is waiting on the owner is not "nothing running". */
export const emptyCopy = (needsYou: boolean): { title: string; desc: string } =>
  needsYou
    ? { title: 'Waiting for you', desc: 'This Bot needs your answer in the chat before it can go on.' }
    : { title: 'Nothing running', desc: 'Plans, background work and routines for this Bot show up here.' }
