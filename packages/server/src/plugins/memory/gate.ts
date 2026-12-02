import type { ToolCtx } from '../../tools/types.js'

/** Taint as one call sees it: what had been read when the model wrote the call (siblings in its batch could not shape it), else the live turn. */
interface Seen { tainted: boolean; sources: readonly string[]; chat: readonly string[] }
export const seenAtCall = (c: Pick<ToolCtx, 'turn' | 'atCall'>): Seen =>
  c.atCall ?? { tainted: c.turn.tainted, sources: [...c.turn.sources], chat: [...(c.turn.chat ?? [])] }

/** Shared owner memory, its summaries and the owner profile shape what every Bot believes: written only in a turn the owner started, in a chat that has read nothing untrusted. */
export type OwnerBlock = 'initiator' | 'turn' | 'chat'
export function ownerWriteBlock(c: Pick<ToolCtx, 'turn' | 'atCall' | 'source' | 'isChild'>): OwnerBlock | undefined {
  if (c.source !== 'user' || c.isChild) return 'initiator'
  const s = seenAtCall(c)
  if (s.tainted || s.sources.length) return 'turn'
  if (s.chat.length) return 'chat'
  return undefined
}

/** Why, in words the Bot can pass on: the chat latch is named as the chat's, never as this turn's. */
export function ownerBlockReason(b: OwnerBlock, c: Pick<ToolCtx, 'turn' | 'atCall'>): string {
  const s = seenAtCall(c)
  if (b === 'turn') return `untrusted content (${[...new Set(s.sources)].join(', ') || 'outside content'}) was read earlier in this turn`
  if (b === 'chat') return `this chat read outside content (${[...new Set(s.chat)].join(', ')}) in an earlier turn; Start fresh clears that`
  return 'this turn was not started by the owner'
}

/** The same rule for a whole turn (owner-fact capture at turn end). */
export const cleanTurnState = (turn: { source: string; tainted: boolean; sources: { size: number }; chat?: { size: number } }): boolean =>
  turn.source === 'user' && !turn.tainted && !turn.chat?.size && turn.sources.size === 0
