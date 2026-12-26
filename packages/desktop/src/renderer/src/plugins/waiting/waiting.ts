import type { Agent, PendingApproval } from '@boathouse/protocol'
import { formatRelative } from '../../lib/format'

/** One thing that needs the owner, for the "Waiting for you" list. */
export interface WaitingItem { id: string; botId: string; botName: string; what: string; /** The command or action itself, when `what` does not already say it. */ detail?: string; age: string; createdAt: number; /** The server judged this safe to answer without reading the card (not Touch ID, not forced), and sent the whole of it. */ inline: boolean; actionHash: string }

/** What will really run: the command (a shell ask's summary, "$ ...", holds only its first line, its detail all of it), else the one-line summary. */
const actionOf = (p: PendingApproval): string => (p.command || (p.summary?.startsWith('$ ') && p.detail) || p.summary || '').trim()

/** Oldest first: the thing that has waited longest is the one to answer first. Asks from Bots that no longer exist are dropped. */
export function waitingItems(pending: readonly PendingApproval[], agents: readonly Pick<Agent, 'id' | 'name'>[], now: number): WaitingItem[] {
  const name = new Map(agents.map((a) => [a.id, a.name]))
  return pending
    .filter((p) => name.has(p.botId))
    .map((p) => {
      const what = (p.intent || p.title || p.summary || 'Wants to do something').trim(), detail = actionOf(p)
      return { id: p.approvalId, botId: p.botId, botName: name.get(p.botId)!, what, ...(detail && detail !== what ? { detail } : {}), age: formatRelative(p.createdAt, now), createdAt: p.createdAt, inline: p.inline && !p.detailCut, actionHash: p.actionHash }
    })
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** The Details empty state. A Bot that is waiting on the owner is not "nothing running". */
export const emptyCopy = (needsYou: boolean): { title: string; desc: string } =>
  needsYou
    ? { title: 'Waiting for you', desc: 'This Bot needs your answer in the chat before it can go on.' }
    : { title: 'Nothing running', desc: 'Plans, background work and routines for this Bot show up here.' }
