import type { Agent, AuthorizedBy, Initiator, Presentation, Surface, Thumb, ToolStatus } from '@tabs/protocol'
import type { Review } from '../approvals.js'
import type { Ctx } from '../ctx.js'
import type { EventOpen } from '../eventline.js'

/** Where a turn's output goes, and whose persona/box/memory it uses. For a thread a plugin drives, entries land in that thread's transcript. */
export interface Target {
  agent: Agent // persona (box, memories, approval modes, instructions)
  tAgentId: string // transcript owner (the Bot itself, or a plugin's thread)
  tSessionId: string
  mSessionId: string // Claude message history session
  author?: string // authorAgentId on entries (the Bot speaking in a shared thread)
  via?: string // tool_use id of the call this turn runs inside (an ask_bot side session): its tool cards group under that call
  /** Subagent transcript (`sub:<taskId>`). Owner-facing cards stay on `tSessionId`. */
  sideSessionId?: string
}

/** Mutable per-turn state shared by every tool call of one runConversation. */
export interface TurnState {
  /** No transcript cards (subagents, heartbeats). */
  quiet: boolean
  /** P5: untrusted content has been read this turn; outbound tools need approval from now on. */
  tainted: boolean
  /** Plugin ids whose untrusted content was read this turn (tags memories/docs for revocation, P6). */
  sources: Set<string>
  /** E6: sources read anywhere in this chat (live, shared by its turns); `chatPrior` = it was non-empty when this turn began. Latches outboundWhenTainted tools and owner-memory writes; shell/web gates stay per turn. */
  chat?: Set<string>
  chatPrior?: boolean
  /** P5: text of the untrusted content read this turn (last 200k chars); a taint gate compares outbound values against it. */
  seen?: string
  /** Length of the Bot-to-Bot chain that started this turn (0 = not started by another Bot). */
  chain?: number
  /** When converse() built this turn. */
  startedAt?: number
  /** L5: the one plan card of this turn. */
  planEntryId?: string
  /** Task contents already announced as completed this turn (no repeat "Completed" lines after a reopen). */
  doneNoted?: Set<string>
  /** Source of the run (suggestions are held for proactive turns, S3). */
  source: Initiator
  why?: string
  /** Set by `reply_to`: the entry this turn's remaining text replies to (default: the message the turn answers). */
  replyTo?: string
  /** The owner message this turn answers. */
  messageId?: string
  /**
   * Ids of the owner's messages this turn has read so far, in the order it read them: the one it answers, others that waited and run with it, and each one sent into it (the loop adds
   * to it). A message that a side turn answers is in that turn's list only. A hidden one (a reaction) has no transcript entry. A turn resumed after a restart starts with none.
   */
  read?: readonly string[]
  /** How many of `read` already had a finished reply when the owner sent the rest into this turn: only the later ones still wait for an answer. */
  answered?: number
  /** Which of this turn's model replies the calls running now are from (0: the first). Calls of one reply were written together, before the Bot had read what any of them returned. */
  round?: number
  /** The calls of the model reply being run now, in its order (`def`: undefined for a server-side or unknown tool), so a tool can tell what runs beside it. */
  batch?: readonly { id: string; name: string; def?: ToolDef }[]
  /** Unattended runs: what the run was started to do, who wrote it, and whether the transcript's owner messages are its context (see ConversationOpts). */
  task?: string
  taskAuthor?: 'owner' | 'bot'
  ownerContext?: boolean
}

export interface ToolCtx {
  ctx: Ctx
  t: Target
  signal: AbortSignal
  /** Aborted when the owner sends a message into this turn while the call runs: a tool that only waits (a poll, a foreground worker) returns early. Not a cancel; the turn goes on. */
  steerSignal?: AbortSignal
  /** The turn this call runs in: the id the loop gives the approval gate as `run`, so a tool that asks itself shares that turn's card folding and one away push. */
  turnId?: string
  toolUseId: string
  /** The transcript entry of this call. */
  toolEntryId: string
  authorizedBy: AuthorizedBy
  /** Push live output (replaces the entry's outputTail). */
  tail(s: string): void
  /** Taint as it stood when the model wrote this call (before its batch ran). Siblings in the same batch cannot have shaped this call's input, so a gate on the input's provenance reads this; undefined = unknown (bridged calls): read `turn`. */
  atCall?: { tainted: boolean; sources: readonly string[]; chat: readonly string[] }
  /** Untrusted content was read before this call or by a call beside it. Unlike turn.tainted, which the loop sets before an untrusted tool runs, so it can't tell that tool's own reads from earlier ones. Undefined = unknown: treat as true. */
  readBefore?: boolean
  /** Who started the run this call belongs to. */
  source: Initiator
  /** Subagent children may not spawn more subagents. */
  isChild: boolean
  /** Subagent tool allowlist. Undefined = the default set (no terminal tools for a child). */
  grant?: readonly string[]
  turn: TurnState
  /** Set when {{vault:...}} placeholders were filled in: may this host receive them (every redirect hop must pass)? */
  vaultAllows?: (host: string) => boolean
  /** Post an interactive card for the owner (the plugin's declared widget type). Returns its entryId, or '' when skipped (quiet turn, over a limit, bad data). The tool's text result is unchanged. */
  widget(type: string, data: unknown, fallback: string): string
  /**
   * Run another enabled tool of this turn through the full pipeline (policy, approval gate, taint, vault, audit, a tool_call card).
   * Resolves with the tool's full text (not spilled), whether it failed, and how the call ended (`denied`: the owner or a policy said no; `cancelled`: stopped, skipped or never answered).
   * `signal` cancels this one call, its waiting approval card included, while the turn goes on. Absent for owner-clicked runs.
   */
  callTool?(name: string, input: Record<string, unknown>, opts?: { signal?: AbortSignal }): Promise<{ text: string; isError: boolean; status?: ToolStatus }>
  /** Set only by the server from an owner action, never from model input: a card click (`account`) or the fields the owner edited while approving (`edited`). */
  trusted?: Record<string, unknown>
  /** Set only inside an isolated triggered-routine run; the tool takes the routine id from here, never from model input. */
  routine?: { id: string; runId: string }
  /**
   * Hand the model images with this call's result (the text `run` returns stays the text). `thumb` is the only thing stored on the
   * transcript entry; the full images live in the message history, which keeps just the latest few (`pruneImages`).
   */
  attach?(images: { mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'; dataBase64: string }[], thumb?: Thumb): void
}

/** What a vault-like plugin installs on `ctx.vault`; the loop calls it around tools that opted in with `ToolDef.vault`. */
export interface VaultHooks {
  /** Throws a normal tool error when a placeholder is not allowed. `used` are the secret names filled in. */
  resolve(call: {
    t: Target; def: ToolDef; turn: TurnState; input: Record<string, unknown>
    toolUseId: string; toolEntryId: string; signal: AbortSignal; source: Initiator; isChild: boolean
  }): Promise<{ input: Record<string, unknown>; used: string[]; allows: (host: string) => boolean }>
  scrub(text: string, used: string[]): string
  /** Scrub every saved secret value from text that is not tied to one call (index lines, summaries). */
  scrubAll?(text: string): string
}

export type { Presentation }

export interface ToolDef {
  name: string
  description: string
  properties: Record<string, object>
  required: string[]
  /** Gated through approvals when set. A function decides per call; `undefined` means this call is not gated (e.g. a screenshot). Resolve it with `toolSurface`. */
  surface?: Surface | ((input: Record<string, unknown>) => Surface | undefined)
  /** Once the turn has read untrusted content, a gated call of this tool always asks the owner, whatever the mode (also inside code mode's bridged calls). */
  gateWhenTainted?: boolean
  /** Also asks once the chat (an earlier turn) read untrusted content: for tools that create lasting autonomy (routines, outcomes). The chat latch never clears, so keep this off everything else. */
  gateWhenChatTainted?: boolean
  /** Acts on the owner's Mac though its surface is computed per call: the kernel refuses it in a box-only chat, like a static host_* tool. */
  ownerMac?: boolean
  /** Stream the model's partial input JSON to the desktop while it writes it (a `tool_input` event); the call itself still runs on the finished input. */
  streamInput?: true
  /** Only reads: changes nothing, sends nothing, runs no code, and touches neither the Bot's computer nor the host. The only tools offered (and callable) while a Bot's `planMode` is on. */
  readOnly?: boolean
  /** A one-line event the chat shows after a successful call (e.g. "Saved a memory ..."); undefined = none. `kind` is the event line's kind. */
  eventLine?(input: Record<string, unknown>, output: string): { text: string; kind: EventOpen['kind'] } | undefined
  /** Safe to run twice with the same input: after a dropped connection (ECONNRESET and the like) the loop runs it once more, in any turn. */
  idempotent?: boolean
  /** Offered only while this returns true (default: always). `session` is the model session of the turn building its tool list (undefined when none is known). */
  when?(ctx: Ctx, agent: Agent, session?: string): boolean
  /** Why `when` is false, shown to the Bot when it calls the tool anyway ("needs an OpenAI key", "turned off in Settings › X"). */
  whenNot?: string
  /** Owning plugin id for a per-run `extraTools` tool (it is in no manifest). */
  plugin?: string
  /**
   * A successful call ends the turn right away: no further model round (`pass`). A function decides per call, from what the model reads of its output; `failed` = another call
   * of the same model reply failed, so there is something left to say. It does not end a turn whose own words announce work that is still to be done.
   */
  endsTurn?: boolean | ((output: string, failed: boolean) => boolean)
  /** This call's output means the next move is the owner's (a question card is up), so an empty reply right after it is correct, not a missed reply. */
  awaitsOwner?: (output: string) => boolean
  /** This call's output leaves nothing to say, so an empty reply right after it is correct too, unless another call of the same reply failed. Unlike `awaitsOwner` nothing is asked of the owner: a reply that then only announces work is still held to it. */
  quietAfter?: (output: string) => boolean
  /**
   * Words of the same model reply that a call of this tool stands in for. Asked with the text so far while it streams: true holds the block back from the chat (the call may still follow).
   * When the finished reply has the call, blocks it returns true for are never shown; without the call they show as usual. Asked for every delta, so check the text first; a throw is false.
   */
  takesBack?(text: string, c: { ctx: Ctx; t: Target; turn: TurnState }): boolean
  /** The result is a text that code may change and write back (a file, a canvas). When it is too long to give to a script whole, the call fails and says this (how to read less) instead of leaving out the middle. */
  noCut?: string
  /** Images this tool attaches are documents the model reads across rounds, not stale screenshots: the current turn keeps the latest dozen. */
  keepImages?: boolean
  /** This tool reports the current state of something (a page, a file). Returns the key of what a call looked at (e.g. the tab); once a newer result for the same key exists, older ones leave the model's history as a short note. `undefined`: not an observation. */
  observation?: (input: Record<string, unknown>) => string | undefined
  /** Waits on the owner by design (a hand-off): exempt from the loop's per-call deadline. */
  noDeadline?: true
  /** This call only waits on outside work (a coding session, a worker) and returns when the owner speaks (it honors `steerSignal`). Returns the line to show while it waits ("Watching Fix login"), or undefined when this call does not wait. While every call in flight is one, the Bot reads as watching, and an owner message goes straight into the turn without triage. */
  watches?(input: Record<string, unknown>, c: { ctx: Ctx; t: Target }): string | undefined
  /** A status poll: the same call repeated is expected until the answer changes, so the loop's repeated-call ladder skips it (the per-tool cap still applies). A function: only the calls it returns true for (asked before the round runs). */
  poll?: true | ((input: Record<string, unknown>, c: { ctx: Ctx; t: Target }) => boolean)
  /** Anthropic strict mode is granted to this tool only after every other eager tool has had its turn (it adds optional params past the 24-param budget; keeps older tools strict). */
  strictLast?: boolean
  /** Not offered to subagent children (no recursion, no owner-facing cards). */
  parentOnly?: boolean
  /** Changes something in a connected app: gated on the `writes` surface when it has none of its own. */
  write?: boolean
  /** Reaches arbitrary URLs the model builds (a local web fetch): gated on the `outbound` surface once the turn is tainted. */
  outboundWhenTainted?: boolean
  /** With `outboundWhenTainted`: false when this call cannot carry data out (a plain GET), so it never gates. Default: gates. */
  taintGate?(input: Record<string, unknown>, c?: { ctx: Ctx; t: Target; turn: TurnState }): boolean
  /** Label of a "remember" button on this call's approval card (e.g. "Always allow example.com"). Clicking it approves and calls `approved` with `always`. */
  /** Repeat approvals with the same key in one run share one card (each call is still asked and resolved on its own). */
  coalesceKey?(input: Record<string, unknown>): string | undefined
  /** The page tab this call acts on (a relay tab id), carried on the pending approval so the owner's tab strip can mark that tab. */
  tabKey?(input: Record<string, unknown>): string | undefined
  rememberLabel?(input: Record<string, unknown>): string | undefined
  /** Called after the owner approved a gated call of this tool; `always` when they clicked the remember button. Must not throw (the loop ignores errors). */
  approved?(input: Record<string, unknown>, c: { ctx: Ctx; t: Target; turn: TurnState; always: boolean; /** `always` from the owner principal, not a paired device: only this may write trustedDomains. */ ownerAlways?: boolean }): void
  /** Site the owner's "Always" click should trust. The kernel adds it to trustedDomains (owner-only); the tool never writes the list itself. */
  alwaysSite?(input: Record<string, unknown>, c: { ctx: Ctx; t: Target }): string | undefined
  /** A plugin `outbound` tool is outbound only when this returns true (e.g. an event with attendees). Default: always. */
  outboundIf?(input: Record<string, unknown>): boolean
  /** Cannot be undone (a permanent delete). Default: outbound or destructive. Consulted by the plan gate. */
  irreversible?(input: Record<string, unknown>): boolean
  /** Raw JSON schema passed to the model as is (MCP tools); `properties`/`required` are then ignored. Never strict. */
  inputSchema?: Record<string, unknown>
  /** Opt in to `{{vault:name}}` substitution in this tool's input. `site` returns the host the call talks to (omit when it has none). */
  vault?: { site?(input: Record<string, unknown>): string }
  /** The tool calls other tools through `ToolCtx.callTool`: siblings in the same round are treated as if it read untrusted data. */
  callsTools?: boolean
  /** Builds the description per Bot/session at snapshot time (replaces `description`); must be deterministic for a given tool set. */
  describe?(ctx: Ctx, agent: Agent, o: { session?: string }): string
  /**
   * Runs before the approval gate. Returns the resolved input (what the approval card, audit and `run` see), or throws a tool error to refuse.
   * Generic seam: a plugin resolves names to ids here so the owner approves what will really happen.
   */
  prepare?(input: Record<string, unknown>, c: { ctx: Ctx; t: Target; turn: TurnState; signal: AbortSignal }): Promise<Record<string, unknown>>
  /** Auto vets this call even when it would run unasked; can only add vetting. */
  autoVet?: boolean
  /**
   * Consulted where the loop decides whether to ask. True skips the gate (authorizedBy stays 'standing'). The LOOP, not this hook,
   * enforces the limits: it is never consulted on Ask, a blocked surface, a tainted turn, an unattended (non-user) turn, a
   * subagent, or a tool that uses vault secrets. Only built-in plugin code can define it (packages and MCP tools cannot).
   */
  skipApproval?(input: Record<string, unknown>, c: { ctx: Ctx; t: Target; tainted: boolean; turn: TurnState }): boolean
  /**
   * Owner-minted waiver scoped to this run (the tool records it in `approved`, keyed by `turn`). Unlike skipApproval it holds in a worker
   * because the owner clicked that worker's own card. The LOOP enforces the limits: never past taint, a floor, destructive, a danger-list hit,
   * Ask or a blocked surface, and only on user/task runs (never routines or heartbeats).
   */
  taskGrant?(input: Record<string, unknown>): boolean
  /**
   * After a successful call that ran without a human approving it: the call that reverses it, or undefined when it cannot be.
   * The loop keeps it on the tool_call card for 30 minutes (Undo button, `POST /api/undo/:entryId`). Inputs must be ids/labels, never secrets.
   */
  undo?(input: Record<string, unknown>, output: string, c: { ctx: Ctx; t: Target }): { label: string; tool: string; input: Record<string, unknown> } | undefined
  /** The call deletes, resets or force-pushes something: the owner is always asked, whatever the mode (a blocked surface stays blocked). */
  destructive?(input: Record<string, unknown>): boolean // MCP tools set it from their delete class
  /** Also asks the owner, but only while the chat is on Ask first: a stricter `destructive` (one plain file delete or overwrite). Auto and Act ignore it. */
  askFirstDestructive?(input: Record<string, unknown>): boolean
  /**
   * Input fields the audit log (tool_call, approval_requested) and the approval rule record only as a character count (`<key>Chars`),
   * e.g. a message body. Redaction only: every other field (who, what) is kept as is, so a call can never be hidden from the log.
   */
  auditRedact?: readonly string[]
  /** The Auto check judges this tool's real input (through redactValue) instead of the audit view, so text it types is seen. Audit and cards are unchanged. */
  autoSeesInput?: boolean
  /** Editable approval preview built from server data (see `Review` in approvals.ts). Called only when the owner is asked. */
  review?(ctx: Ctx, t: Target, input: Record<string, unknown>): Promise<Review | undefined>
  /** One line for the approval card. `x` is the calling Bot, for tools whose card names a resolved account. May throw: the call then fails before asking. */
  summary(input: Record<string, unknown>, x?: { ctx: Ctx; agent: Agent }): string
  /** Full detail for the approval card (defaults to pretty JSON). */
    detail?(input: Record<string, unknown>, x?: { ctx: Ctx; agent: Agent }): string
  /**
   * Human-readable approval card (real subjects/names instead of ids). Wrap lookups in `lookupTimeout`.
   * SECURITY: must never hide what the tool does. An input id that fails to resolve must be shown (e.g. "Not found: <id>"),
   * not silently dropped. Errors/timeouts fall back to a generic card (see present.ts).
   */
  present?(ctx: Ctx, input: Record<string, unknown>, o: { agent: Agent; /** Approving this card could mint a `taskGrant` that the gate would honour (not Ask, blocked, tainted, floored). */ taskGrantable?: boolean }): Promise<Presentation>
  run(input: Record<string, unknown>, c: ToolCtx): Promise<string>
}

/** A tool's own surface for this input, if it has one. */
export const toolSurface = (def: Pick<ToolDef, 'surface'> | undefined, input: Record<string, unknown>): Surface | undefined =>
  typeof def?.surface === 'function' ? def.surface(input) : def?.surface

/** The Bot a tool acts for: routine runs (rt:<id>) and heartbeats (hb:<id>) carry a hidden scope in tAgentId, thread drivers' scoped threads keep theirs. */
export const botIdOf = (t: { tAgentId: string; agent: { id: string } }): string => (/^(rt|hb):/.test(t.tAgentId) ? t.agent.id : t.tAgentId)
export const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new Error(`"${name}" must be a string`)
  return v
}
/** T2: no tool call holds a turn longer than this (the loop aborts it). */
export const TOOL_DEADLINE_MS = 10 * 60_000
/** A foreground shell's own timeout stays under the deadline so the command times out first and its partial output reaches the model. */
export const SHELL_FG_MAX_SEC = TOOL_DEADLINE_MS / 1000 - 30
export const optNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export const S = (description: string) => ({ type: 'string', description })
