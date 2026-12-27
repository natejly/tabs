import type { Ctx } from '../../ctx.js'
import type { ToolCtx } from '../../tools/types.js'

/** Taint as one call sees it: what had been read when the model wrote the call (siblings in its batch could not shape it), else the live turn. */
interface Seen { tainted: boolean; sources: readonly string[]; chat: readonly string[] }
export const seenAtCall = (c: Pick<ToolCtx, 'turn' | 'atCall'>): Seen =>
  c.atCall ?? { tainted: c.turn.tainted, sources: [...c.turn.sources], chat: [...(c.turn.chat ?? [])] }

/**
 * A Bot the owner keeps to itself (Bot settings > More; one made from a file starts so) reads what all Bots share and never writes it: the others act on that text at their
 * own level. The same switch pauses its messages to them.
 */
export const readsOnly = (ctx: Ctx, agentId: string): boolean => !!ctx.agents.get(agentId)?.pauseBotMessages

/** Shared owner memory, its summaries and the owner profile shape what every Bot believes: written only in a turn the owner started, in a chat that has read nothing untrusted, by a Bot the owner lets change it. */
export type OwnerBlock = 'readonly' | 'initiator' | 'turn' | 'chat'
export function ownerWriteBlock(c: Pick<ToolCtx, 'ctx' | 't' | 'turn' | 'atCall' | 'source' | 'isChild'>): OwnerBlock | undefined {
  if (readsOnly(c.ctx, c.t.agent.id)) return 'readonly' // first: a fresh chat, which the other reasons point to, would not help
  if (c.source !== 'user' || c.isChild) return 'initiator'
  const s = seenAtCall(c)
  if (s.tainted || s.sources.length) return 'turn'
  if (s.chat.length) return 'chat'
  return undefined
}

/** Why, in words the Bot can pass on: the chat latch is named as the chat's, never as this turn's. */
export function ownerBlockReason(b: OwnerBlock, c: Pick<ToolCtx, 'turn' | 'atCall'>): string {
  if (b === 'readonly') return 'the owner lets you read what their Bots share, not change it; they can allow it in your Bot settings, under More'
  const s = seenAtCall(c)
  if (b === 'turn') return `untrusted content (${[...new Set(s.sources)].join(', ') || 'outside content'}) was read earlier in this turn`
  if (b === 'chat') return `this chat read outside content (${[...new Set(s.chat)].join(', ')}) in an earlier turn; Start fresh clears that`
  return 'this turn was not started by the owner'
}

/** The whole refusal: `usual` is the tool's own sentence, which sends the Bot to a fresh chat; a read-only Bot is told what works there. */
export const ownerRefusal = (b: OwnerBlock, c: Pick<ToolCtx, 'turn' | 'atCall'>, usual: string): string =>
  b === 'readonly' ? `Not saved: ${ownerBlockReason(b, c)}. Keep it as your own memory instead: memory_note without a scope, which only you read. If the other Bots need it, tell the owner.` : `${usual} (Why: ${ownerBlockReason(b, c)}.)`

/** The same for a summary call, which has nothing to keep elsewhere. */
export const ownerSkip = (b: OwnerBlock, c: Pick<ToolCtx, 'turn' | 'atCall'>, what: 'compressed' | 'edited'): string =>
  `Skipped: ${b === 'readonly' ? ownerBlockReason(b, c) : `the shared memory is only ${what} in a chat with the owner (${ownerBlockReason(b, c)})`}.`

/** The same rule for a whole turn (owner-fact capture at turn end); the Bot itself is checked with `readsOnly`. */
export const cleanTurnState = (turn: { source: string; tainted: boolean; sources: { size: number }; chat?: { size: number } }): boolean =>
  turn.source === 'user' && !turn.tainted && !turn.chat?.size && turn.sources.size === 0
