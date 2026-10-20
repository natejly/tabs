import type { Agent, AuthorizedBy, Initiator, Surface } from '@grokbot/protocol'
import type { Ctx } from '../ctx.js'

/** Where a turn's output goes, and whose persona/box/memory it uses. For a room, entries land in the room's transcript. */
export interface Target {
  agent: Agent // persona (box, memories, approval modes, instructions)
  tAgentId: string // transcript owner (the Bot itself, or the room)
  tSessionId: string
  mSessionId: string // Claude message history session
  author?: string // authorAgentId on entries (room members)
}

export interface ToolCtx {
  ctx: Ctx
  t: Target
  signal: AbortSignal
  toolUseId: string
  authorizedBy: AuthorizedBy
  /** Push live output (replaces the entry's outputTail). */
  tail(s: string): void
  /** Who started the run this call belongs to. */
  source: Initiator
  /** Subagent children may not spawn more subagents. */
  isChild: boolean
}

export interface ToolDef {
  name: string
  description: string
  properties: Record<string, object>
  required: string[]
  /** Gated through approvals when set. */
  surface?: Surface
  /** One line for the approval card. */
  summary(input: Record<string, unknown>): string
  /** Full detail for the approval card (defaults to pretty JSON). */
  detail?(input: Record<string, unknown>): string
  run(input: Record<string, unknown>, c: ToolCtx): Promise<string>
}

export const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new Error(`"${name}" must be a string`)
  return v
}
export const optNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export const S = (description: string) => ({ type: 'string', description })
