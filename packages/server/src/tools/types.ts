import type { Agent, AuthorizedBy, Initiator, Surface, Thumb } from '@grokbot/protocol'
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
  /** The transcript entry of this call. */
  toolEntryId: string
  authorizedBy: AuthorizedBy
  /** Push live output (replaces the entry's outputTail). */
  tail(s: string): void
  /** Who started the run this call belongs to. */
  source: Initiator
  /** Subagent children may not spawn more subagents. */
  isChild: boolean
  turn: TurnState
  /** Set when {{vault:...}} placeholders were filled in: may this host receive them (every redirect hop must pass)? */
  vaultAllows?: (host: string) => boolean
  /** Post an interactive card for the owner (the plugin's declared widget type). Returns its entryId, or '' when skipped (quiet turn, over a limit, bad data). The tool's text result is unchanged. */
  widget(type: string, data: unknown, fallback: string): string
  /** Set only inside an isolated triggered-routine run; the tool takes the routine id from here, never from model input. */
  routine?: { id: string; runId: string }
  /**
   * Hand the model images with this call's result (the text `run` returns stays the text). `thumb` is the only thing stored on the
   * transcript entry; the full images live in the message history, which keeps just the latest few (`pruneImages`).
   */
  attach(images: { mediaType: 'image/jpeg' | 'image/png'; dataBase64: string }[], thumb?: Thumb): void
}

/** What a vault-like plugin installs on `ctx.vault`; the loop calls it around tools that opted in with `ToolDef.vault`. */
export interface VaultHooks {
  /** Throws a normal tool error when a placeholder is not allowed. `used` are the secret names filled in. */
  resolve(call: {
    t: Target; def: ToolDef; turn: TurnState; input: Record<string, unknown>
    toolUseId: string; toolEntryId: string; signal: AbortSignal; source: Initiator; isChild: boolean
  }): Promise<{ input: Record<string, unknown>; used: string[]; allows: (host: string) => boolean }>
  scrub(text: string, used: string[]): string
}

export interface ToolDef {
  name: string
  description: string
  properties: Record<string, object>
  required: string[]
  /** Gated through approvals when set. A function decides per call; `undefined` means this call is not gated (e.g. a screenshot). Resolve it with `toolSurface`. */
  surface?: Surface | ((input: Record<string, unknown>) => Surface | undefined)
  /** Once the turn has read untrusted content, a gated call of this tool always asks the owner, whatever the mode. */
  gateWhenTainted?: boolean
  /** Not offered to subagent children (no recursion, no owner-facing cards). */
  parentOnly?: boolean
  /** Changes something in a connected app: gated on the `writes` surface when it has none of its own. */
  write?: boolean
  /** Reaches arbitrary URLs the model builds (a local web fetch): gated on the `outbound` surface once the turn is tainted. */
  outboundWhenTainted?: boolean
  /** Raw JSON schema passed to the model as is (MCP tools); `properties`/`required` are then ignored. Never strict. */
  inputSchema?: Record<string, unknown>
  /** Opt in to `{{vault:name}}` substitution in this tool's input. `site` returns the host the call talks to (omit when it has none). */
  vault?: { site?(input: Record<string, unknown>): string }
  /**
   * Input fields the audit log (tool_call, approval_requested) and the approval rule record only as a character count (`<key>Chars`),
   * e.g. a message body. Redaction only: every other field (who, what) is kept as is, so a call can never be hidden from the log.
   */
  auditRedact?: readonly string[]
  /** One line for the approval card. */
  summary(input: Record<string, unknown>): string
  /** Full detail for the approval card (defaults to pretty JSON). */
  detail?(input: Record<string, unknown>): string
  run(input: Record<string, unknown>, c: ToolCtx): Promise<string>
}

/** A tool's own surface for this input, if it has one. */
export const toolSurface = (def: Pick<ToolDef, 'surface'> | undefined, input: Record<string, unknown>): Surface | undefined =>
  typeof def?.surface === 'function' ? def.surface(input) : def?.surface

export const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new Error(`"${name}" must be a string`)
  return v
}
export const optNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export const S = (description: string) => ({ type: 'string', description })
