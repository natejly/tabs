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

/** Mutable per-turn state shared by every tool call of one runConversation. */
export interface TurnState {
  /** No transcript cards (subagents, heartbeats). */
  quiet: boolean
  /** P5: untrusted content has been read this turn; outbound tools need approval from now on. */
  tainted: boolean
  /** Plugin ids whose untrusted content was read this turn (tags memories/docs for revocation, P6). */
  sources: Set<string>
  /** L5: the one plan card of this turn. */
  planEntryId?: string
  /** Source of the run (suggestions are held for proactive turns, S3). */
  source: Initiator
  why?: string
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
  turn: TurnState
  /** Post an interactive card for the owner (the plugin's declared widget type). Returns its entryId, or '' when skipped (quiet turn, over a limit, bad data). The tool's text result is unchanged. */
  widget(type: string, data: unknown, fallback: string): string
}

export interface ToolDef {
  name: string
  description: string
  properties: Record<string, object>
  required: string[]
  /** Gated through approvals when set. */
  surface?: Surface
  /** Not offered to subagent children (no recursion, no owner-facing cards). */
  parentOnly?: boolean
  /** Changes something in a connected app: gated on the `writes` surface when it has none of its own. */
  write?: boolean
  /** Reaches arbitrary URLs the model builds (a local web fetch): gated on the `outbound` surface once the turn is tainted. */
  outboundWhenTainted?: boolean
  /** Raw JSON schema passed to the model as is (MCP tools); `properties`/`required` are then ignored. Never strict. */
  inputSchema?: Record<string, unknown>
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
