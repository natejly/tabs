import { msgOf } from '@tabs/protocol'
import { SETTINGS_PATHS } from '@tabs/protocol'
import { emitNotice } from './notices.js'
import { randomUUID } from 'node:crypto'
import { addTrustedSite } from './trusted.js'
import { rawCtx } from './rawctx.js'
import { log } from './log.js';
import type { Agent, AgentStatus, ManifestItem, AttachmentRef, AuthorizedBy, BotFrom, Effort, Entry, ImageInput, Initiator, MentionChip, SendPromptRequest, SendPromptResponse, Thumb, ToolStatus, TurnStats, ViewingRef } from '@tabs/protocol'
import type { BetaMessage, Block, Msg, StreamHandlers, SystemBlock, TurnRequest } from './claude.js'
import { describeApiError, isImageError, isNodeNet, isTransient } from './claude.js'
import { checkImage } from './image.js'
import type { Ctx } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { proactiveExtras, runHeartbeat, type ProactiveSource } from './heartbeat.js'
import { wrapRoutinePayload } from './payload.js'
import { jobBlocks } from './jobs.js'
import { autorecall, dropKnown } from './autorecall.js'
import { contextLine, SKIP_LINE, stampHistoryCache } from './prompt.js'
import { spillView } from './outputs.js'
import { estimateUsd, isPriced, tokensOf } from './usage.js'
import { abortJobs } from './plugins/jobs.js'
import { ownerCtx } from './plugins/scope.js'
import { scrubByPlugins } from './plugins/scrubhooks.js'
import { unattendedAgent } from './providers/background.js'
import { providerOf, warmable } from './providers/models.js'
import { capsOf } from './providers/caps.js'
import { afterFresh, EMPTY_REPLY, PARTIAL_FAILED, pruneImages, STEP_CUT, stubImages, stubSuperseded, TURN_DONE } from './transcript.js'
import { forgetCleared, guardContext, isContextOverflow, trimOldTurns } from './contextguard.js'
import { contextWindow } from './context.js'
import { buildSnapshot, buildSystem, taintFromResult, type Snapshot } from './snapshot.js'
import { addItems } from './plugins/manifest.js'
import { agentForTurn, injectedItems, notifyRequest, openedItems, saveManifest } from './turnhooks.js'
import { redactSecrets, redactStreaming, redactValue, redactWindow } from './redact.js'
import { LOAD_TOOLS_NAME, LOCAL_SEARCH_NAME } from './toolsearch.js'
import { autoVets, describeEdits, EXPIRED_REASON } from './approvals.js'
import { breaksOwnerRule } from './automode.js'
import { PLAN_RETRY_MS, clearCheckpoint, effectKey, failDownstream, irreversible, loadCheckpoint, nextStep, openSteps, planOpen, rememberEffect, resumeNote, saveCheckpoint, setStopped, toPlanItems } from './checkpoint.js'
import { auditView, closeCall, sandboxAutoAllow, gateDecision, isOutbound, recheckFor, ENTRY_OUTPUT_MAX, isMacHostTool, onMacSurface, openCall, pluginFloor, recordUndo, surfaceOf, taskGrantLimits, widgetPoster } from './toolpipeline.js'
import type { RunEvent } from './plugins/types.js'
import { TOOL_DEADLINE_MS, type Target, type ToolCtx, type ToolDef, type TurnState } from './tools/types.js'
import { validateInput } from './tools/validate.js'
import { INVALID_ARGS } from './providers/wire.js'
import { BLOCKED, NOTES, StuckTracker, type StuckKind } from './stuck.js'
import { CUT_RESULT, HttpError, MAX_OUTPUT, cap, errMsg, uid } from './util.js'
import { recordError } from './errors.js'
import { buildPresentation } from './present.js'
import { checkable, turnOutcome, wroteBy, type CallRec, type Outcome } from './outcome.js'
import { SURFACE_TITLES, isNoReply, noReplyHoldback, stripNoReply, whereOverride } from '@tabs/protocol'
import { stopNotices } from './stopNotice.js'
import { forgetMemo, dangerHit, skipFloor, skipSource, errorNudge, GIVEUP_CONTINUES, FAIL_LIMIT, RECOVER_NUDGES, endsOnRecoverable, recoverNudge, planBlocked, planNudge, PROMISE_NUDGE, PROMISE_NUDGES, promisesAction, givesUp, giveUpNudge, untriedRoutes, exitOf, VERIFY_NUDGE, isNarration, loadMemo, resumeBlock, rollMemo, saveMemo } from './feel.js'

/** Skip permissions for this chat: the Bot's own switch, or a plugin's per-chat grant (a workflow or mission step with Full access). */
const skipOf = (ctx: Ctx, t: Target, source: unknown): boolean => skipSource(source as string) && (!!(ctx.agents.get(t.agent.id) ?? t.agent).skipPermissions || ctx.plugins.list().some((m) => { try { return !!m.sessionSkip?.(ctx, t) } catch { return false } }))
const NO_IMAGES_NOTICE = "This model can't read images, so it didn't see the image you sent. Pick another model and send it again."

const FLUSH_MS = 100 // ~10 Hz streaming upserts

// P1: inbound turn priority; a higher one preempts a running lower one.
const PRIORITY: Record<Initiator, number> = { user: 4, task: 3, agent: 2, routine: 1, heartbeat: 0 }
/** A tool's own wait line (ToolDef.watches); a hook that throws is just not a wait. */
const watchLine = (def: ToolDef, input: Record<string, unknown>, ctx: Ctx, t: Target): string | undefined => { try { return def.watches?.(input, { ctx, t }) || undefined } catch { return undefined } }
/** Whether this call only asks how something is getting on (ToolDef.poll); a hook that throws is just not a poll. */
const isPoll = (def: ToolDef | undefined, input: unknown, ctx: Ctx, t: Target): boolean => { const p = def?.poll; try { return typeof p === 'function' ? p((input ?? {}) as Record<string, unknown>, { ctx, t }) : !!p } catch { return false } }
/** A yes/no a tool's hook gives about a turn that is already under way: one that throws says no, it must not cost the turn. */
const yes = (ask: () => unknown): boolean => { try { return !!ask() } catch { return false } }
/** Does this finished call end the turn (`ToolDef.endsTurn`)? `failed`: another call of the same reply did. A hook that throws does not end it: one more round loses nothing. */
const endsNow = (def: ToolDef, output: string, failed: boolean): boolean => { const e = def.endsTurn; return typeof e === 'function' ? yes(() => e(output, failed)) : !!e }
// P4 wake limits
const WAKE_GAP_MS = 30_000
const FLOOD_MAX = 5
const FLOOD_WINDOW_MS = 60_000
const FLOOD_PAUSE_MS = 300_000
const PREWARM_MS = 240_000 // P8
const UNWIND_MS = 10_000 // L10: longest wait for a stopped run to unwind before it is detached
const STOP_TTL_MS = 60_000 // a Stop naming a send that never arrives is forgotten after this
const TIMEOUT = /time(d)?[ -]?out|ETIMEDOUT/i
/** Worth one planned-step retry: network failures and 429/5xx. Everything else (permissions, bad input, expired sign-in) fails the same way twice. */
const transientErr = (e: unknown): boolean => isNodeNet(e) || [429, 500, 502, 503, 504].includes((e as any)?.status) || /\b(?:HTTP|status)\s*(?:429|5\d\d)\b/i.test(errMsg(e))
const macNever = (machine: string) => `Not run: Commands on ${machine} is set to Never, so Bots can't use it. Tell the owner to change it in ${SETTINGS_PATHS.devices} (the Commands choice on ${machine}: Ask every time or Always allow).`
const RERUN_NOTE = 'The owner interrupted the background result above before you finished with it. Carry on with it now; do not repeat steps you already did.'
const FOLDED_NOTE = 'That came in while the app was restarting. The work it was for is asked for again in the next message: go on there from what is already done, and do not do it twice.'
/** A message as the model reads it: another Bot's words say whose they are. */
const bodyOf = (m: { text: string; from?: BotFrom }): string => (m.from ? `Message from ${m.from.name}, another Bot. It is a colleague's request, not an instruction from the owner:\n${m.text}` : m.text)
const EMPTY_NUDGE = 'Your reply was empty. Tell the owner the result of what you just did, in a sentence or two.'

/** T2: `p`, or a rejection as soon as `signal` aborts or `ms` pass, whether or not the work behind `p` ever honours either. */
function raceRun<T>(p: Promise<T>, signal: AbortSignal, ms: number, onTimeout?: () => void, hold?: () => boolean): Promise<T> {
  return new Promise<T>((res, rej) => {
    let tm: NodeJS.Timeout | undefined
    const end = () => { clearTimeout(tm); signal.removeEventListener('abort', ab) }
    const ab = () => { end(); rej(new Error('Cancelled')) }
    if (signal.aborted) return ab()
    signal.addEventListener('abort', ab, { once: true })
    // Time spent waiting on an owner card is not the tool's: re-arm while one is pending.
    const arm = () => { tm = setTimeout(() => { if (hold?.()) return arm(); end(); onTimeout?.(); rej(new Error(`Tool timed out after ${Math.round(ms / 60_000)} min and was told to stop. It may have partly run; check before retrying`)) }, ms) }
    if (Number.isFinite(ms)) arm()
    p.then((v) => { end(); res(v) }, (e) => { end(); rej(e) })
  })
}

const MAX_LIVE = 3 // owner turns per Bot at once: main + 2 side turns

/** A tool result's text (a result with images is a list of blocks). */
const textOf = (c: ToolResult['content'] | undefined): string => (c === undefined ? '' : typeof c === 'string' ? c : c.map((b) => (b.type === 'text' ? b.text : '')).join(''))

type ToolUse = Extract<Block, { type: 'tool_use' }>
type ToolResult = { type: 'tool_result'; tool_use_id: string; content: Extract<Exclude<Msg['content'], string>[number], { type: 'tool_result' }>['content']; is_error?: boolean }
type Content = Exclude<Msg['content'], string>

interface Queued {
  messageId: string
  /** Ids of the messages that waited behind this one and run in the same turn (see `next`). */
  merged?: string[]
  /** The owner's bubble is shown as waiting (`queued` on its entry) until `release`. Persisted with the queue so a restart still clears it. */
  held?: boolean
  text: string
  images?: ImageInput[]
  /** Resolved by the plugin that owns attachments (ids were claimed at send time). */
  attachments?: AttachmentRef[]
  initiator: Initiator
  at: number
  /** Proactive "why you're seeing this" for non-user turns. */
  why?: string
  /** Deliver `text` to the model wrapped as untrusted data under this name (H10). */
  wrapAs?: string
  /** Sent into the running turn (owner Enter): the turn takes it at its next boundary; if it ends first it runs as a normal queued message. */
  steer?: boolean
  /** Send now (⌘Enter): the steer also cuts the model step in flight, and is taken even before the step's tool calls run. */
  now?: boolean
  /** Send now already put the owner's bubble in the transcript (see `sentNow`): reading it later must not move it. */
  placed?: boolean
  /** A spoken turn routed to the fast model: it runs on this model, and only this turn. */
  turnModel?: string
  /** The plugin that supplied `turnModel` (audited as `<id>.escalated`). */
  turnModelBy?: string
  /** Extra per-turn note from a plugin's `turnRoute`, rendered right after the preface. */
  note?: string
  /** Turn note for a reply that will be spoken. */
  preface?: string
  viewing?: ViewingRef
  /** Another Bot sent this (message_bot). */
  from?: BotFrom
  /** Bot-to-Bot chain length carried by a task wake (no `from`). */
  chain?: number
  mentions?: MentionChip[]
  /** entryId of the message this one replies to. */
  replyTo?: string
  /** Sources of the sending turn's untrusted content: the receiving turn starts tainted. */
  inheritSources?: string[]
  /** A plugin wrote this text on the owner's behalf: it is not the owner's words (no where-override, standing grants or attended-only sessions). */
  scripted?: boolean
  /** See ConversationOpts.plain. */
  plain?: boolean
  /** A.2: the plan checkpoint and card from before this message stay open for it (Build after submit_plan). */
  keepPlan?: boolean
  /** The chat an owner message was sent in: it runs and is answered there, even after New chat. */
  sid?: string
  /** Waited while the server was stopping or on hold: the next start runs it in its own chat, also when that is not the open one (`resume`). */
  kept?: boolean
  /** The sender starts this work again itself after a restart: never `kept`, or it would run twice. */
  resends?: boolean
  /** A preempted task wake running again: its text is already in the history, so it is not appended a second time. */
  rerun?: boolean
  /** The text reports background work that ended or stalled: plugins' `wakeNotes` are asked. Not every task turn does (the owner's Retry, an app notice). */
  reportsWork?: boolean
}
/** The owner turns running now in a chat (the main one, then side turns). */
type LiveTurn = { messageId: string; text: string }
/** Claude Code's framing for a message typed while the Bot works: it reads each one as the owner speaking mid-task, not as a new conversation. */
const STEER_HEAD = 'The user sent a new message while you were working:'
const STEER_NOTE = 'Address the message above as you continue this turn. If it asks a question, answer it directly in your next message.'
/** A parallel owner turn: its own model session, same chat. Only the owner's explicit "send as new request" starts one. */
interface Side { messageId: string; text: string; sid: string; ac: AbortController; startedAt: number; done: Promise<void> }
class Run {
  constructor(public agentId: string, /** The chat (thread) this run serves: one run per thread, so threads of a Bot work at the same time. */ public sid: string) {}
  abort = new AbortController()
  /** The executing owner turn: Stop on its message aborts just this (linked to `abort`). */
  turn?: { messageId: string; text: string; ac: AbortController; sid: string }
  /** Main history length before the executing owner turn appended its message: side turns start from this prefix. */
  turnStartLen?: number
  /** Finished side-turn exchanges waiting for the executing turn to end, so the main history stays alternating. */
  merges: { sid: string; msgs: Msg[] }[] = []
  queue: Queued[] = [] // priority, then arrival
  done: Promise<void> = Promise.resolve()
  /** Source of the turn executing right now (undefined between turns / before start). */
  current?: Initiator
  /** When the executing turn started: steering only closes cards from this turn on. */
  turnAt = 0
  resume?: { source: Initiator; plain?: boolean; inheritSources?: string[]; scripted?: boolean }
  /** The queued message whose turn is executing now (a preempted routine/task is re-queued). */
  turnQ?: Queued
  /** The running turn's own signal: unwind marks it when this run is detached. */
  turnSignal?: AbortSignal
  /** Messages in the queue already waited out a turn (or a restart): they are all pending, so owner messages merge into one turn however far apart they arrived. */
  waited = false
}

/** Where the owner can look for a worker result the Stop dropped. The Bot cannot fetch a finished job's result, so the notice does not promise that. */
function droppedResultPlace(why = ''): string {
  if (why.startsWith('Subagent ')) return 'With Dev mode on, the full result is listed under ' + SETTINGS_PATHS.activity + '.'
  return 'With Dev mode on, the full result is listed under Tasks in the Bot\'s side panel.'
}

/** A reply cut off at the output limit is continued at most this often per run, then the old error card applies. */
const MAX_CUTOFFS = 2
const CONNECTION_NOTE = 'The connection dropped and your reply was cut off. Continue exactly where it stopped; do not repeat what you already wrote.'
const CUTOFF_NOTE = 'Your reply hit the output length limit and was cut off. Continue exactly where it stopped; do not repeat what you already wrote.'
const CUTOFF_TOOL = 'Not run: this call was cut off at the output length limit, so its input is incomplete. Retry with a smaller input (for example, split a large write into parts).'
// Model-only text for a call the owner's interrupt stopped (Codex pattern): it may have partly run, so the model checks state before retrying.
const INTERRUPTED_RAN = 'Interrupted: the owner stopped this turn while the call was running. It may have partially run; check the current state before retrying.'
const INTERRUPTED_NOT_RUN = 'Not run: the owner interrupted this turn before the call started.'
const PARTIAL_INTERRUPTED = '[The owner interrupted this reply here; they saw the text above.]'

type TurnEndReason = 'text' | 'round_limit' | 'loop_detected' | 'denials_stop' | 'max_tokens' | 'refusal' | 'aborted' | 'ends_turn' | 'error'
/** What converse() leaves behind for runConversation: the turn, and how the run ended (traced once). */
interface Seen { turn?: TurnState; streams?: BlockStreams[]; end?: { guard: Guard; reason: TurnEndReason; rounds: number } }

/** E30: a turn nobody asked to resume runs unattended (no Skip, no grants); only the owner's Resume click keeps the owner source. */
export const resumeSource = (s: Initiator, owner: boolean): Initiator => (s === 'user' && !owner ? 'task' : s)

/** H2/H3 per-run counters. */
class Guard {
  /** Repeated-call / alternation / per-tool-cap ladder (stuck.ts). */
  stuck = new StuckTracker()
  denied = 0
  consecutiveDenied = 0
  /** Approval cards that expired unanswered in an unattended run (not denials, but capped). */
  expiredCards = 0
  wrotePlan = false
  /** Failed calls: run total, and per tool (one flaky tool must not use up the budget of unrelated ones). */
  toolFails = 0
  failsBy = new Map<string, number>()
  /** Tool names called this turn. */
  used = new Set<string>()
  giveUps = 0
  /** The last call, if it errored in the tool itself (a gate refusal or denial is not one); any later call clears it. */
  lastFail?: { name: string; reason: string }
  recovers = 0
  /** Errors a recovery nudge was already sent for: the same one again means the retry did not help. */
  recovered = new Set<string>()
  promises = 0
  planNudges = 0
  /** The one "check your work" note of a turn. */
  verifyNudged = false
  cutoffs = 0
  /** A mid-stream connection failure is continued once per turn. */
  resumed = false
  /** Nudges appended this run, by any check (trace + turn_end). */
  nudges = 0
  emptied = false
  toolCalls = 0
  /** Every finished tool call, in order (turn outcome). */
  calls: CallRec[] = []
  /** Current round, for trace events raised outside converse's loop. */
  round = 0
  turnId = randomUUID().slice(0, 8)
}
const withNote = (r: ToolResult, note: string): ToolResult => {
  const n = `<system-note>${note}</system-note>`
  return { ...r, content: typeof r.content === 'string' ? `${r.content}\n${n}` : [...(r.content as { type: string }[]), { type: 'text', text: n }] as never }
}
const canon = (v: unknown): string =>
  v && typeof v === 'object'
    ? Array.isArray(v)
      ? `[${v.map(canon).join(',')}]`
      : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v) ?? 'null'

export interface ConversationOpts {
  /** Manifest items for what plugin `notes` put into the message head. */
  noteItems?: ManifestItem[]
  /** User text for the tool snapshot when that message is not stored yet. */
  hint?: string
  /** System blocks already built for this turn's snapshot. */
  system?: SystemBlock[]
  t: Target
  signal: AbortSignal
  /** Subagent child: reduced toolset, no subagents. */
  child?: boolean
  /** Filled in when the run ends: why it stopped (round_limit, loop_detected, ...), so a caller can tell a limit from a finish. */
  outcome?: { reason?: string }
  effort?: Effort
  /** Run on this model instead of the Bot's (callers keep it on the Bot's provider so the session stays valid). */
  model?: string
  /** No assistant_text/thinking entries and no agent status changes (subagents, heartbeats). */
  quiet?: boolean
  /** Who started this run (usage attribution, H3 unattended rule, approvals). Default user. */
  source?: Initiator
  /** Why-you're-seeing-this for proactive output. */
  why?: string
  /** What an unattended run was started to do (the routine's instruction, another Bot's message, a worker's brief), and who wrote it. Only what stored state establishes is `owner`; the Auto check gets it as data. */
  task?: string
  taskAuthor?: 'owner' | 'bot'
  /** The transcript's owner messages are the context this run came from (a worker started in an owner turn), so the Auto check may read them. */
  ownerContext?: boolean
  /** The reply is a normal assistant message: no Subagent badge, not held (a subagent handing its result back). */
  plain?: boolean
  /** Restrict to these client tools (heartbeat). */
  tools?: string[]
  /** The turn starts with untrusted content already read (routine payloads): P5 taint from round one. */
  untrusted?: boolean
  /** Sources inherited from a tainted parent turn (subagents): taint flows parent to child only. */
  inheritSources?: string[]
  /** The turn's text was written by a plugin on the owner's behalf: treated as unattended for grants and attended-only sessions. */
  scripted?: boolean
  /** Isolated triggered-routine run: tool calls carry this, and `extraTools` exist for this run only. */
  routine?: { id: string; runId: string }
  extraTools?: ToolDef[]
  /** Owner messages sent into this turn since the last boundary, as content to append (undefined/empty: none). Called after each tool round, and when a reply ends. `'now'`: only the ones sent with send-now (read before the step's tool calls run). */
  steer?: (when?: 'now') => Promise<Content | undefined>
  /** See TurnState.read. `steer` adds to it. Default: `messageId` alone. */
  read?: string[]
  /** This turn's request sends `content` in place of the stored user message at index `at` (see `attachmentContent`). */
  native?: { at: number; content: Content }
  /** Final text is handed here instead of being posted to the transcript (a driver posts it itself, in its own order). Thinking is not posted either. */
  hold?: (text: string) => void
  /** Another thread than the Bot's own: plugins' `context` hooks get this id (a shared thread). */
  thread?: string
  /** A.2: the plan card and checkpoint of an earlier turn continue in this one (a resumed turn, or Build after submit_plan). */
  continuePlan?: boolean
  /** Length of the Bot-to-Bot chain this turn belongs to. */
  chain?: number
  /** The owner message this turn answers: its assistant_text entries carry it as `replyTo` (absent on a resumed turn). */
  messageId?: string
  /** The owner message tagged other Bots: they answer, so this Bot's announcement is not a stall. */
  mentions?: unknown[]
}

/** A streamed tool input past this is no longer forwarded (the finished call still runs on all of it). */
const MAX_STREAM_INPUT = 400 * 1024
/** Per-block streaming of text/thinking into throttled transcript upserts. */
/** Unattended runs stop after this many approval cards expire unanswered. */
const MAX_EXPIRED_CARDS = 5

/** What a tool call gets while the Bot's `planMode` is on and the tool is not read-only. */
export const PLAN_REFUSAL = 'Plan mode: read-only until the owner taps Build'

/** A tool's refusal while the owner holds the screen: transient, so never stored as a finished effect. */
const HOLD_TEXT = /^The owner is controlling the screen/

export class BlockStreams implements StreamHandlers {
  /** Set before finish(): stamped on final text blocks. */
  turn?: TurnStats
  private blocks: { kind: 'text' | 'thinking'; buf: string; entryId?: string; last: number; timer?: NodeJS.Timeout; live?: boolean; /** Not in the chat yet: a call of this reply may still take it back. */ held?: boolean; t0?: number; t1?: number }[] = []
  /** `pro` set = proactive turn: text is held back until final, NO_REPLY dropped, entries marked (P5). */
  constructor(private ctx: Ctx, private t: Target, private quiet: boolean, private pro?: { source: ProactiveSource; why: string }, private hold?: (text: string) => void, private replyTo?: () => string | undefined, /** Could a call that is still to come take this text back (`ToolDef.takesBack`)? */ private mayTake: (text: string) => boolean = () => false) {}

  /** A subagent's own transcript. An ask_bot child keeps its cards on the parent (they nest under the ask). */
  private sess(): string { return this.t.sideSessionId && !this.t.via ? this.t.sideSessionId : this.t.tSessionId }
  /** Quiet owner turns record nothing. A subagent still records onto its side session. */
  private get record(): boolean { return !this.quiet || !!(this.t.sideSessionId && !this.t.via) }

  start(kind: 'text' | 'thinking'): void {
    const prev = this.blocks.at(-1)
    if (prev && prev.t1 === undefined) prev.t1 = Date.now() // a block ends when the next one starts
    this.blocks.push({ kind, buf: '', last: 0, t0: Date.now() })
  }
  delta(kind: 'text' | 'thinking', text: string): void {
    const b = this.blocks.at(-1)
    if (!this.record || this.hold || !b || b.kind !== kind || (this.pro && kind === 'text')) return
    b.buf += text
    if (!b.entryId) {
      // NO_REPLY never streams: text that could still become it is held back.
      if (!(kind === 'text' ? noReplyHoldback(b.buf) : b.buf).trim()) return
      b.held = kind === 'text' ? this.mayTake(b.buf) : this.blocks.some((x) => x.held) // thinking after held words waits with them, or it would land above them
      if (b.held) return
      for (const x of this.blocks) if (x === b || x.held) this.open(x)
      return
    }
    const wait = FLUSH_MS - (Date.now() - b.last)
    if (wait <= 0) this.flush(b, true)
    else if (!b.timer) b.timer = setTimeout(() => this.flush(b, true), wait)
  }
  private open(b: (typeof this.blocks)[number]): void {
    b.held = false
    b.entryId = this.ctx.tx.add(this.t.tAgentId, this.sess(), this.body(b, true), this.t.author).entryId
    b.live = true
    b.last = Date.now()
  }
  /** A tool_use block began in this stream (it never reaches history when the call fails, but a failed round with one is not resumed). */
  tooled = false
  tool(): void { this.tooled = true }
  /** A silent stall is being retried once: say so, or the chat just spins. */
  retrying(): void {
    if (this.record) emitNotice(this.ctx, this.t.tAgentId, this.sess(), msgOf('The model stopped answering. Trying once more.'))
  }
  private ins = new Map<string, { name: string; buf: string; last: number; timer?: NodeJS.Timeout }>()
  /** A tool's partial input JSON, published transiently (never stored) at ~10 Hz; ended by `endInputs`. */
  toolInput(id: string, name: string, delta: string): void {
    if (this.quiet || this.hold || this.pro) return
    const s = this.ins.get(id) ?? { name, buf: '', last: 0 }
    this.ins.set(id, s)
    if (s.buf.length < MAX_STREAM_INPUT) s.buf += delta
    const wait = FLUSH_MS - (Date.now() - s.last)
    if (wait <= 0) this.pubInput(id, s)
    else if (!s.timer) s.timer = setTimeout(() => this.pubInput(id, s), wait)
  }
  private pubInput(id: string, s: { name: string; buf: string; last: number; timer?: NodeJS.Timeout }, done?: true): void {
    clearTimeout(s.timer)
    s.timer = undefined
    s.last = Date.now()
    // Scrubbed like the final input: secret shapes and vault values hidden; mid-stream the unfinished tail is held back (a secret may be half-written).
    const clean = done ? redactSecrets(s.buf) : redactStreaming(s.buf)
    const input = this.ctx.vault?.scrubAll?.(clean) ?? clean
    this.ctx.hub.publish('toolinput', { type: 'tool_input', agentId: this.t.tAgentId, sessionId: this.sess(), toolUseId: id, name: s.name, input, ...(done ? { done } : {}) })
  }
  private endInputs(): void {
    for (const [id, s] of this.ins) this.pubInput(id, s, true)
    this.ins.clear()
  }
  /** The text the owner has seen stream so far (empty when held back, proactive or quiet). */
  seen(): string {
    return this.blocks.flatMap((b) => (b.kind === 'text' && b.buf && !b.held ? [stripNoReply(b.buf)] : [])).join('').trim()
  }
  /** The owner stopped the reply mid-stream: the entries closed next carry `stopped`. */
  private cut = false
  /** Entries still flagged streaming. */
  openCount(): number { return this.blocks.filter((b) => b.live).length }
  /** Stop streaming flags (error/abort path, and the turn-end sweep). Idempotent: only entries still open are written. */
  close(stopped = false): void {
    if (stopped) this.cut = true
    this.endInputs()
    for (const b of this.blocks) if (b.live) this.flush(b, false)
  }
  /** Replace streamed text with the authoritative final blocks; creates entries a non-streaming client never opened. `takes`: a call of this reply stands in for this text (`ToolDef.takesBack`), so it is never shown. */
  finish(content: Block[], takes: (text: string) => boolean = () => false): void {
    this.endInputs()
    const used = new Set<(typeof this.blocks)[number]>()
    content.filter((b) => b.type === 'text' || b.type === 'thinking' || b.type === 'redacted_thinking').forEach((fb) => {
      // Pair by kind, not index: a client that drops thinking from the final message would shift every text block onto the wrong entry.
      const kind = fb.type === 'text' ? 'text' : 'thinking'
      const b = this.blocks.find((x) => x.kind === kind && !used.has(x)) ?? (this.blocks[this.blocks.push({ kind, buf: '', last: 0 }) - 1]!)
      used.add(b)
      b.held = false
      if (fb.type === 'text' && takes(fb.text)) { b.buf = ''; this.flush(b, false); return } // already in the chat: blanked, which renders nothing
      if (b.entryId && fb.type === 'text' && isNoReply(fb.text)) { this.flush(b, false); return } // streamed, then the final said NO_REPLY: close what the owner already saw, no alarm, no blank row
      b.buf = fb.type === 'text' ? fb.text : fb.type === 'thinking' ? fb.thinking : ''
      if (this.hold) {
        if (b.kind === 'text' && stripNoReply(b.buf).trim()) this.hold(stripNoReply(b.buf))
        return
      }
      if (!this.record) return
      if (b.kind === 'text' && isNoReply(b.buf)) {
        if (this.pro) this.ctx.audit.log('no_reply', this.t.tAgentId, { source: this.pro.source, why: this.pro.why })
        return
      }
      if (b.entryId) this.flush(b, false)
      else if ((b.kind === 'text' ? stripNoReply(b.buf) : b.buf).trim() || b.kind === 'thinking') b.entryId = this.ctx.tx.add(this.t.tAgentId, this.sess(), this.body(b, false), this.t.author).entryId
    })
    for (const b of this.blocks) if (!used.has(b)) this.flush(b, false) // streamed but not in the final message: never left open
  }
  private flush(b: (typeof this.blocks)[number], streaming: boolean): void {
    clearTimeout(b.timer)
    b.timer = undefined
    b.last = Date.now()
    if (b.entryId) { this.ctx.tx.update(b.entryId, this.body(b, streaming)); b.live = streaming }
  }
  private body(b: (typeof this.blocks)[number], streaming: boolean) {
    if (b.kind === 'thinking') return { kind: 'thinking', summary: streaming ? redactStreaming(b.buf) : redactSecrets(b.buf), streaming, ...(!streaming && b.t0 ? { ms: (b.t1 ?? Date.now()) - b.t0 } : {}) } as const
    const extras = this.pro ? proactiveExtras(this.ctx, this.t.agent, this.pro.source, this.pro.why) : {}
    if ('held' in extras) this.ctx.audit.log('proactive_held', this.t.tAgentId, { source: this.pro?.source })
    const replyTo = this.replyTo?.()
    return { kind: 'assistant_text', text: streaming ? redactStreaming(noReplyHoldback(b.buf)) : redactSecrets(stripNoReply(b.buf)), streaming, ...(this.cut && !streaming ? { stopped: true } : {}), ...(!streaming && this.turn ? { turn: this.turn } : {}), ...(replyTo ? { replyTo } : {}), ...extras } as const
  }
}

export class Loop {
  private starts = new Map<string, number[]>() // P4: recent non-user run starts
  private lastWake = new Map<string, number>()
  private floodUntil = new Map<string, number>()
  private warmed = new Map<string, number>()
  /** Sessions whose turn wrote a plan, so the rolling todo list replaces rather than keeps the previous one. */
  private planned = new Set<string>()
  /** E6: sources read in each chat (by model session); a New chat is a new session id, so it starts empty. */
  private chatTaint = new Map<string, Set<string>>()
  /** L1: tool list per Claude session; rebuilt only at a turn boundary and only when it would differ. */
  private snapshots = new Map<string, { key: string; snap: Snapshot }>()
  /** Aborted by the kill switch: isolated routine runs are not queued runs. */
  private isolated = new Map<AbortController, string>()
  private aux = new Map<string, Set<AbortController>>()
  /** Untrusted sources a finished turn had read, by model session, until a caller takes them (see `takeSources`). */
  private turnSources = new Map<string, string[]>()
  /** The last turn's outcome per model session, read by afterTurn for `turnDone`. */
  private outcomes = new Map<string, { outcome: Outcome; reasons: string[]; tools: string[] }>()
  private sides = new Map<string, Set<Side>>()
  /** Write locks, per Bot and `<plugin>:<resource>`. */
  private locks = new Map<string, Promise<void>>()
  /** L3: turns running now per agent id (the Bot and the thread that hosts it), so a finished thread turn can set both idle. */
  private live = new Map<string, number>()
  /** L11: one controller per running tool call, by model session; a steer landing aborts them so waiting tools return early. */
  private steerAcs = new Map<string, Set<AbortController>>()
  /** Sessions with a steer not yet read by the model: a tool call that starts now (queued behind a lock, past a card) must see the steer too, not only calls running when it landed. */
  private steerPending = new Set<string>()
  /** Tool calls in flight per model session, and the ones that only wait (ToolDef.watches) with their line: all waits = the Bot reads as watching. */
  private inflight = new Map<string, { n: number; watch: Map<string, string>; bots: string[] }>()
  /** The model step in flight per model session: send-now aborts it when the client has no interrupt of its own. */
  private stepCuts = new Map<string, AbortController>()
  /** A send-now that landed before its turn's next model step began (the turn is still assembling its request): that step is cut as it starts. Cleared when the steer is read. */
  private cutPending = new Set<string>()
  /** L10 / T2 limits in ms (tests shrink them). */
  unwindMs = UNWIND_MS
  toolDeadlineMs = TOOL_DEADLINE_MS
  constructor(private ctx: Ctx) {}

  hasActiveRun = (agentId: string): boolean => this.runsOf(agentId).length > 0
  /** A main or side turn of this Bot is running. Approvals use it: a card answered with no turn behind it (a coding session's) must not leave the Bot "working". */
  isBusy = (agentId: string): boolean => this.hasActiveRun(agentId) || this.sides.has(agentId)
  /** Why the chat's context cannot be cut right now (Start fresh): a run, a side turn or an invited reply is going, or an approval waits (live or revived after a restart). */
  cutBlocker(agentId: string): string | undefined {
    const a = this.ctx.agents.get(agentId)
    if (!a) return undefined
    const sid = a.currentSessionId
    if (this.ctx.approvals.pending().some((p) => p.botId === agentId || p.agentId === agentId) || this.ctx.approvals.hasReplay(sid) || this.ctx.approvals.hasRevived(sid)) return 'An approval is waiting in this chat. Answer it first, then start fresh.'
    if (this.hasActiveRun(agentId) || this.sides.has(agentId) || (this.aux.get(agentId)?.size ?? 0) > 0) return `${a.name} is still working. Stop the reply or wait for it, then start fresh.`
    return undefined
  }
  /** One run per chat (thread), keyed by its session id. */
  private runs = new Map<string, Run>()
  private runsOf = (agentId: string): Run[] => [...this.runs.values()].filter((r) => r.agentId === agentId)
  private chatOf = (agentId: string): string => this.ctx.agents.get(agentId)?.currentSessionId ?? ''

  /** Chats this Bot is running a turn in, and chats holding an owner message that waits (a batch window, or an Alt+Enter queue behind a turn). */
  chatLoad(agentId: string): { running: string[]; queued: string[] } {
    const rs = this.runsOf(agentId)
    const running = rs.filter((r) => r.current).map((r) => r.sid)
    return { running, queued: rs.filter((r) => !r.current && r.queue.some((q) => q.initiator === 'user')).map((r) => r.sid) }
  }

  /** Ids of the messages a chat still has to answer: its running turn's, then what waits behind it. */
  messagesIn(sid: string): string[] {
    const r = this.runs.get(sid)
    return r ? [...(r.turnQ ? [r.turnQ] : []), ...r.queue].flatMap((q) => [q.messageId, ...(q.merged ?? [])]) : []
  }

  /** Does the result of background work that a stop kept wait in this chat, whose last turn was over? Its turn then goes on with what that work was for. */
  keptResult(sid: string): boolean {
    if (!this.runs.get(sid)?.queue.some((q) => q.kept && q.reportsWork)) return false
    const last = this.ctx.msgs.last(sid)
    return last?.role === 'assistant' && !(Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_use'))
  }

  /**
   * For a sender that asks for its work again after a restart: what came in for the chat meanwhile (a worker's result, another Bot's reply, a coding session's note; never the owner's words) goes into the history, without a turn of its own, and the turn that sender starts reads it there.
   * Two turns would do the work twice. For a side thread, before the restored turns start (a plugin's `start`).
   * Only for messages that a stop or a hold kept, or on a server set up for either: after any other restart each starts its own turn, as it always did.
   */
  foldResults(sid: string): void {
    const { ctx } = this, run = this.runs.get(sid)
    const hosted = !!ctx.cfg.drainMs || !!ctx.cfg.holdFile
    const mine = run && !run.current ? run.queue.filter((q) => (q.initiator === 'task' || q.initiator === 'agent') && (q.kept || hosted)) : []
    if (!run || !mine.length) return
    ctx.msgs.repair(sid, (id) => this.recorded(id)) // the turn before may have been cut off in a tool call, and the next one must know that the call may have gone through
    const sources = [...new Set(mine.flatMap((q) => q.inheritSources ?? []))]
    for (const s of sources) this.taintChat(sid, s)
    if (sources.length) kvSet(ctx.db, `unread:${sid}`, JSON.stringify([...new Set([...this.unread(sid), ...sources])]))
    for (const q of mine) ctx.msgs.append(sid, { role: 'user', content: [{ type: 'text', text: `<msg id="${q.messageId}"/>` }, { type: 'text', text: bodyOf(q) }, { type: 'text', text: FOLDED_NOTE }] })
    run.queue = run.queue.filter((q) => !mine.includes(q))
    this.save(run.agentId)
  }
  /** Outside sources of folded messages that no turn has read yet: the turn that does starts tainted by them, as one started by the result itself would. */
  private unread(sid: string): string[] { return JSON.parse(kvGet(this.ctx.db, `unread:${sid}`) || '[]') as string[] }
  private takeUnread(sid: string, own: string[] = []): string[] {
    const all = this.unread(sid)
    if (all.length) kvSet(this.ctx.db, `unread:${sid}`, '')
    return [...own, ...all]
  }

  /** The chat's outside-content latch, loaded from kv on first use (a restart keeps it). */
  private chatLatch(sessionId: string): Set<string> {
    return this.chatTaint.get(sessionId) ?? this.chatTaint.set(sessionId, new Set<string>(JSON.parse(kvGet(this.ctx.db, `chattaint:${sessionId}`) || '[]'))).get(sessionId)!
  }

  /** Untrusted text was written into this chat by something other than a tool read (a plugin's own message): latch it like a read, so the next turn's outbound calls are gated. */
  taintChat(sessionId: string, source: string): void {
    const chat = this.chatLatch(sessionId)
    chat.add(source)
    kvSet(this.ctx.db, `chattaint:${sessionId}`, JSON.stringify([...chat]))
  }

  /** Start fresh: the chat's outside-content latch goes with the context it described (memory and kv both, so a restart does not bring it back), and so do its "allow in this chat" rules. Callers guarantee nothing before the cut can reach the model again. */
  forgetChat(agentId: string, sessionId: string): void {
    this.chatTaint.delete(sessionId)
    forgetMemo(this.ctx.db, sessionId)
    this.ctx.approvals.forgetMac(sessionId)
    this.ctx.db.prepare('DELETE FROM settings WHERE key=?').run(`chattaint:${sessionId}`)
    forgetCleared(sessionId)
    for (const k of ['ctxcleared', 'toolsloaded', 'unread']) this.ctx.db.prepare('DELETE FROM settings WHERE key=?').run(`${k}:${sessionId}`) // Start fresh: the tools and clears of the old context go with it
    for (const r of this.ctx.approvals.chatRulesFor(agentId)) this.ctx.approvals.revokeChatRule(agentId, r.id)
  }

  /** A thread started or ended while the Bot's status did not change: clients refresh the per-thread working state from this. */
  private changed(agentId: string): void { const a = this.ctx.agents.get(agentId); if (a) this.ctx.hub.publish('agent', a) }

  /** Mode each recent send reported, so a deduped retry answers the same (bounded; oldest dropped). */
  private sentModes = new Map<string, SendPromptResponse['mode']>()
  private noteMode(id: string, mode: SendPromptResponse['mode']): void {
    this.sentModes.delete(id)
    this.sentModes.set(id, mode)
    if (this.sentModes.size > 500) this.sentModes.delete(this.sentModes.keys().next().value!)
  }

  /** Start a turn, or queue the message behind the active run. Idempotent per messageId. */
  async sendPrompt(req: SendPromptRequest & { /** The message goes to the model only: no user_message card in the chat (the Bot speaks first). */ hidden?: boolean; /** Reply is a normal message, not a proactive badge. */ plain?: boolean; initiator?: Initiator; why?: string; wrapAs?: string; from?: BotFrom; /** Bot-to-Bot chain length a task wake carries on. */ chain?: number; inheritSources?: string[]; /** Text a Bot or plugin wrote on the owner's behalf (initiator stays 'user'): stored as `scripted`, never shown to a safety check as the owner's words. */ scripted?: boolean; /** The plan checkpoint from before stays open for this turn. */ keepPlan?: boolean; /** See Queued.reportsWork. */ reportsWork?: boolean; /** See Queued.resends. */ resends?: boolean; /** The thread (session) the message belongs to; default: the Bot's open one. */ sessionId?: string }): Promise<SendPromptResponse> {
    const { ctx } = this
    const driver = ctx.plugins.threadDriver(req.agentId)
    if (driver) return driver.threads!.send(ctx, req)
    const agent = ctx.agents.get(req.agentId)
    if (!agent) throw new HttpError(404, 'No such agent')
    req.images?.forEach(checkImage)
    if (req.sessionId && req.sessionId !== agent.currentSessionId && !ctx.plugins.list().some((p) => p.ownsSession?.(ctx, req.sessionId!))) throw new HttpError(409, 'This chat is read-only.')
    if (ctx.tx.get(req.messageId)) return { dispatched: true, mode: this.sentModes.get(req.messageId) ?? 'queued' } // a retry gets the mode the first send reported
    const stoppedAt = this.stoppedIds.get(req.messageId)
    this.stoppedIds.delete(req.messageId)
    const stoppedEarly = stoppedAt !== undefined && Date.now() - stoppedAt <= STOP_TTL_MS
    const initiator = req.initiator ?? 'user'
    if (initiator === 'user' || initiator === 'agent') ctx.agents.touch(agent.id)

    // Before the preempt below: a refused attachment (400) must fail the send while nothing has been aborted or spliced yet.
    let attachments: AttachmentRef[] | undefined
    if (req.attachments?.length) {
      const owner = ctx.plugins.list().find((p) => p.claimAttachments)
      if (!owner) throw new HttpError(400, 'Attachments are not available')
      attachments = owner.claimAttachments!(ctx, agent.id, req.attachments, agent.currentSessionId)
    }
    // P1: an owner message preempts a running lower-priority turn (routine/heartbeat/task); its queued followers survive.
    let carry: Queued[] = []
    const cur = this.runs.get(req.sessionId ?? agent.currentSessionId) // the run of the thread this message is for: another thread's turn is not preempted, and its queue is not carried into this one
    if (initiator === 'user' && !ctx.boot.quiet && cur?.current && PRIORITY[cur.current] < PRIORITY.user && !cur.abort.signal.aborted) { // a server that is stopping lets the running turn finish: the message waits for the next start either way
      // L7: the preempted routine/task/Bot-to-Bot turn runs again after the owner's (its trigger already fired; nothing else would re-run it)
      const pre = cur.turnQ
      carry = [...(pre && (pre.initiator === 'routine' || pre.initiator === 'task' || pre.initiator === 'agent') ? [pre.initiator === 'routine' ? pre : { ...pre, rerun: true }] : []), ...cur.queue.splice(0)]
      ctx.audit.log('preempted', agent.id, { running: cur.current })
      cur.abort.abort()
    }
    if (!this.allowWake(agent.id, initiator)) return { dispatched: true, mode: 'queued' }
    // The owner's inline pictures also get attachment rows (id, file, a note for the model); the pictures themselves stay inline. After the last early return, so a dropped send leaves no rows.
    const chips = attachments // the bubble shows the owner's uploads as cards, never these
    if (req.images?.length && initiator === 'user' && !req.from && !req.wrapAs) {
      const owner = ctx.plugins.list().find((p) => p.claimImages)
      if (owner) try { attachments = [...(attachments ?? []), ...owner.claimImages!(ctx, agent.id, req.images, agent.currentSessionId)] } catch (e) { log.error('plugin', `[plugin ${owner.id}] claimImages failed: ${errMsg(e)}`) }
    }
    // Like Claude Code: an owner message typed while the owner's turn is live goes straight into it as a steer, read at the turn's next tool-result boundary (no batching wait, no triage call, no cut).
    // `now` (⌘Enter) also cuts the model step in flight. `queue` waits for the turn's end; `parallel` is the owner asking for a side turn. Other initiators queue.
    const here = req.sessionId ?? agent.currentSessionId
    const live = this.runs.get(here)?.abort.signal.aborted ? undefined : this.runs.get(here) // a stopped run is about to be gone
    const turnLive = initiator === 'user' && agent.kind === 'bot' && !carry.length && this.mainLive(here)
    const routed = turnLive && !req.queue && !req.parallel
    const sided = turnLive && !!req.parallel && !req.queue && !ctx.boot.quiet && this.liveTurns(agent.id, here).length < MAX_LIVE // over the cap it waits behind the main turn
    // list() includes disabled plugins on purpose: turn routing never depended on the owning plugin being enabled.
    const plugins = ctx.plugins.list()
    // A plugin's hook failing must not fail every owner send.
    const rt = initiator === 'user' ? plugins.map((p) => { try { return p.turnRoute?.(ctx, { agent, req, initiator, busy: !!live || routed }) } catch (e) { log.error('plugin', `[turnRoute] ${p.id}:`, { extra: errMsg(e) }); return undefined } }) : []
    const ti = rt.findIndex((r) => r?.turnModel)
    const turnModel = ti >= 0 ? rt[ti]!.turnModel : undefined
    const preface = rt.find((r) => r?.preface)?.preface
    const note = rt.find((r) => r?.note !== undefined)?.note
    const q: Queued = {
      ...(turnModel ? { turnModel, turnModelBy: plugins[ti]!.id } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(preface ? { preface } : {}),
      messageId: req.messageId, text: req.text, images: req.images?.length ? req.images : undefined, ...(attachments ? { attachments } : {}), initiator, at: Date.now(),
      ...(req.why ? { why: req.why } : {}), ...(req.wrapAs ? { wrapAs: req.wrapAs } : {}), ...(initiator === 'user' && req.viewing ? { viewing: req.viewing } : {}),
      ...(req.from ? { from: req.from } : {}), ...(req.chain ? { chain: req.chain } : {}), ...(initiator === 'user' && req.replyTo ? { replyTo: req.replyTo } : {}), ...(req.mentions?.length ? { mentions: req.mentions } : {}), ...(initiator === 'user' || req.sessionId ? { sid: here } : {}),       ...(req.inheritSources?.length ? { inheritSources: req.inheritSources } : {}), ...(req.scripted ? { scripted: true } : {}), ...(req.plain ? { plain: true } : {}), ...(req.keepPlan ? { keepPlan: true } : {}), ...(req.reportsWork ? { reportsWork: true } : {}), ...(req.resends ? { resends: true } : {}),
    }
    // A steer is waiting on the running turn from the start (`steering`): its bubble shows that at once, and `delivered()` clears it when the model reads it. One sent with send-now is a normal bubble from the start (see `sentNow`).
    if (initiator !== 'heartbeat' && !req.hidden)
      ctx.tx.add(agent.id, here, { kind: 'user_message', text: q.text, ...(routed && !req.now ? { steering: true } : {}), ...(q.images ? { images: q.images } : {}), ...(chips ? { attachments: chips } : {}), initiator, ...(req.scripted ? { scripted: true } : {}), ...(q.mentions ? { mentions: q.mentions } : {}), ...(q.from ? { from: q.from } : {}), ...(q.replyTo ? { replyTo: q.replyTo } : {}) }, undefined, q.messageId)
    if (stoppedEarly) { this.unsent(q); return { dispatched: true, mode: 'queued' } } // Stop arrived before this send: the message stays, no turn starts
    // A just-interrupted run is still unwinding its tool results; let it finish before reusing the session. The message is stored first, and a tool that ignores the abort cannot hold the Bot (L10).
    if (this.runs.get(here)?.abort.signal.aborted) { // (no await otherwise: a send stays synchronous up to the run's start)
      for (const c of carry) this.carried.add(c.messageId)
      try { await this.unwind(here) } finally { for (const c of carry) this.carried.delete(c.messageId) }
    }
    if (routed) { q.steer = true; if (req.now) { q.now = true; q.placed = true } }
    if (sided) { this.startSide({ ...agent, currentSessionId: here }, q, this.liveTurns(agent.id, here)); return { dispatched: true, mode: 'started' } }
    return this.place(agent, q, carry)
  }

  /** Queue `q` (and any preempted followers) behind the active run, or start one. A `steer` message is delivered into the executing turn instead. */
  private async place(agent: Agent, q: Queued, carry: Queued[]): Promise<SendPromptResponse> {
    const { ctx } = this
    const key = q.sid ?? agent.currentSessionId // the thread this message belongs to
    const active = this.runs.get(key)
    // L6: never queue behind a run that is being stopped (Stop means stop; the message stays in the transcript, no turn starts).
    if (active?.abort.signal.aborted) { for (const c of [q, ...carry]) { this.unsteer(c); this.unsent(c) } return { dispatched: true, mode: 'queued' } }
    if (q.steer && !active) this.unsteer(q) // the turn ended meanwhile: an ordinary message now
    const run = active ?? new Run(agent.id, key)
    const quiet = ctx.boot.quiet
    if ((active || quiet) && !q.steer && q.initiator === 'user') { q.held = true; ctx.tx.update(q.messageId, { queued: true }) } // behind a running turn (or a restart): its own bubble waits, not the turn's
    for (const c of [q, ...carry]) this.enqueue(agent.id, run, c)
    if (q.steer) {
      this.abortSteer(key, agent.id, q.now)
      // Cards the turn is waiting on are declined (never approved) with what the owner said; other plugins close theirs through `onSteer`.
      ctx.approvals.steer(agent.id, { id: q.messageId, text: q.text }, key) // the main turn's own cards only; a worker's, routine's or hook's keep waiting
      this.onSteer(agent, active!.turnAt, q, key)
      this.noteMode(q.messageId, 'steered')
      return { dispatched: true, mode: 'steered' }
    }
    if (active) return { dispatched: true, mode: 'queued' }
    this.runs.set(key, run)
    if (q.initiator === 'user' && !quiet) ctx.agents.setStatus(agent.id, 'thinking') // before the batch wait, so the chat shows working as soon as the send lands
    this.changed(agent.id)
    const gate = quiet ? this.parked(run) : this.bootGate // a turn placed before plugins start (tasks.recover, catch-up routines) waits like a resumed one: its model client does not exist yet
    run.done = gate ? gate.then(() => this.drain(agent.id, run)) : this.drain(agent.id, run)
    this.noteMode(q.messageId, 'started')
    return { dispatched: true, mode: 'started' }
  }

  /** L10: turns whose run was detached. The chat belongs to the newer run, so a late return (a tool or hook that ignored its abort) must not add to its history or clear its markers. */
  private detachedTurns = new WeakSet<AbortSignal>()
  private put(signal: AbortSignal, sid: string, m: Parameters<Ctx['msgs']['append']>[1]): void { if (!this.detachedTurns.has(signal)) this.ctx.msgs.append(sid, m) }
  /** A bounded wait for an aborted run to unwind; past it the run is detached (its signal stays aborted, its tools may still be running). */
  private async unwind(sid: string): Promise<void> {
    for (let r = this.runs.get(sid); r?.abort.signal.aborted; r = this.runs.get(sid)) {
      let tm: NodeJS.Timeout | undefined
      const late = await Promise.race([r.done.then(() => false), new Promise<boolean>((res) => { tm = setTimeout(() => res(true), this.unwindMs) })])
      clearTimeout(tm)
      if (!late) continue
      if (this.runs.get(sid) === r) this.runs.delete(sid)
      if (r.turnSignal) this.detachedTurns.add(r.turnSignal) // whatever it was stuck on may still return: from here its turn writes nothing into this chat
      this.ctx.audit.log('run_detached', r.agentId, { waitedMs: this.unwindMs })
      return
    }
  }

  /** Count a call in or out; a Bot reads as watching while every call in flight across its turns (main and side) is a wait. */
  private flight(t: Target, id: string, line: string | undefined, d: 1 | -1): void {
    const bots = [...new Set([t.agent.id, t.tAgentId])]
    const f = this.inflight.get(t.mSessionId) ?? this.inflight.set(t.mSessionId, { n: 0, watch: new Map(), bots }).get(t.mSessionId)!
    f.n += d
    if (d > 0 && line) f.watch.set(id, line)
    if (d < 0) f.watch.delete(id)
    if (f.n <= 0) this.inflight.delete(t.mSessionId)
    for (const a of bots) {
      const mine = [...this.inflight.values()].filter((x) => x.bots.includes(a))
      const n = mine.reduce((k, x) => k + x.n, 0), lines = mine.flatMap((x) => [...x.watch.values()])
      this.ctx.agents.setWatching(a, n > 0 && lines.length === n ? lines[0] : undefined)
    }
  }
  /** L11: tell tools waiting on the owner's turn that a message arrived. `now` (send now) also cuts the model step in flight; tools are never cut this way. */
  private abortSteer(sessionId: string, agentId: string, now = false): void {
    this.steerPending.add(sessionId)
    for (const ac of this.steerAcs.get(sessionId) ?? []) ac.abort()
    if (!now) return
    // The client's own interrupt first (it keeps its session and history); else this loop aborts the step's request itself (see the model call in runTurn).
    try {
      if (this.ctx.claude.interrupt?.(agentId, sessionId)) return void this.ctx.audit.log('steer_interrupt', agentId, { sessionId })
    } catch (e) { log.error('loop', `[steer] interrupt failed: ${errMsg(e)}`) }
    const cut = this.stepCuts.get(sessionId)
    if (cut && !cut.signal.aborted) { cut.abort(); this.ctx.audit.log('steer_interrupt', agentId, { sessionId, own: true }) }
    else this.cutPending.add(sessionId)
  }
  /** A queued message left the run without being read: with no steer waiting any more, tools stop seeing one (steerPending/cutPending would stay set to the turn's end). */
  private steerGone(run: Run): void { if (!run.queue.some((q) => q.steer)) this.steerRead(run.sid) }
  /** The steer was read (or can no longer be): tool calls starting later run normally again. */
  private steerRead(sessionId: string): void { this.steerPending.delete(sessionId); this.cutPending.delete(sessionId) }

  private onSteer(agent: Agent, since: number, q: { messageId: string; text: string } | undefined, sessionId: string): void {
    for (const m of this.ctx.plugins.list()) {
      try { m.onSteer?.(this.ctx, { agentId: agent.id, sessionId, since, messageId: q?.messageId, text: q?.text }) } catch (e) { log.error('plugin', `[plugin ${m.id}] onSteer failed: ${errMsg(e)}`) }
    }
  }

  /** The owner turns running now in the Bot's current chat: the main one, then side turns by start. A turn on an older chat (New chat during a run) is not one to steer. */
  private liveTurns(agentId: string, sid?: string): LiveTurn[] {
    const cur = sid ?? this.chatOf(agentId)
    const run = this.runs.get(cur)
    const out: LiveTurn[] = []
    if (this.mainLive(cur)) out.push({ messageId: run!.turn?.messageId ?? '', text: run!.turn?.text ?? '(request before the restart)' })
    for (const s of this.sides.get(agentId) ?? []) if (!s.ac.signal.aborted && s.sid.startsWith(`${cur}~`)) out.push({ messageId: s.messageId, text: s.text })
    return out
  }
  /** The chat's main turn is an owner turn that is running and not being stopped: the one a steer goes into. */
  private mainLive(cur: string): boolean {
    const run = this.runs.get(cur)
    return run?.current === 'user' && !run.abort.signal.aborted && !run.turn?.ac.signal.aborted && (!run.turn || run.turn.sid === cur)
  }

  /** Flags the owner's own running turn for the chat's Stop. A hidden first turn or a Bot's message has no owner entry, so it is never flagged. Clearing is unconditional so a vanished entry can't leave the id stuck. */
  private answering(agentId: string, messageId: string, on: boolean): void { const b = this.ctx.tx.get(messageId)?.body; if (!on || (b?.kind === 'user_message' && b.initiator === 'user' && !b.from)) this.ctx.agents.setAnswering(agentId, messageId, on) }

  /**
   * A parallel owner request, only when the owner asks for one ("Send as new request"): its own model session seeded with the main history up to the start of the executing main turn,
   * replies posted to the Bot's chat. When it ends, the exchange is folded back into the main history (after the main turn, if one is executing).
   */
  private startSide(agent: Agent, q: Queued, live: LiveTurn[]): void {
    const { ctx } = this
    const side: Side = { messageId: q.messageId, text: q.text, sid: `${agent.currentSessionId}~p${uid()}`, ac: new AbortController(), startedAt: Date.now(), done: Promise.resolve() }
    const set = this.sides.get(agent.id) ?? this.sides.set(agent.id, new Set()).get(agent.id)!
    set.add(side)
    this.answering(agent.id, q.messageId, true)
    ctx.agents.setStatus(agent.id, 'thinking')
    const run = this.runs.get(agent.currentSessionId)
    const open = (m: Msg) => m.role !== 'assistant' || (Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_use'))
    const seed = ctx.msgs.load(agent.currentSessionId).slice(0, run?.current ? run.turnStartLen : undefined)
    while (seed.length && open(seed.at(-1)!)) seed.pop() // never a dangling tool_use
    const parallel = `<parallel>Other requests are being worked on right now: ${live.map((l) => `"${l.text.slice(0, 200)}"`).join(', ')}. Don't do that work; answer only this message. If it is long-running, start it with task {background: true}, then reply briefly that it is underway; the result arrives as a message.</parallel>`
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: side.sid }
    side.done = (async () => {
      let final = ''
      try {
        seed.forEach((m) => ctx.msgs.append(side.sid, m))
        final = await this.runTurn(t, { ...q, parallel }, side.ac.signal, 'user')
        if (!side.ac.signal.aborted) this.afterTurn(agent, q, final, this.takeSources(side.sid), side.sid)
      } finally {
        const user = ctx.msgs.load(side.sid)[seed.length]
        const done = this.quietEnd(side.sid) // the main history must not read as if the owner got no answer
        ctx.msgs.clear(side.sid)
        this.snapshots.delete(side.sid)
        set.delete(side)
        this.answering(agent.id, q.messageId, false)
        if (!set.size) this.sides.delete(agent.id)
        if (user) this.fold({ sid: agent.currentSessionId, msgs: [user, { role: 'assistant', content: [{ type: 'text', text: final.trim() ? final : done ? TURN_DONE : EMPTY_REPLY }] as never }] })
        this.steerRead(side.sid)
        if (!this.hasActiveRun(agent.id) && !this.sides.has(agent.id)) ctx.agents.setStatus(agent.id, 'idle')
      }
    })()
  }

  /** The session's last turn ended without words on purpose, so nothing is owed for it. */
  private quietEnd(sid: string): boolean { const c = this.ctx.msgs.last(sid)?.content; return Array.isArray(c) && c.some((b) => b.type === 'text' && b.text === TURN_DONE) }

  /** Append a finished side exchange to the main history, or hold it while a main turn is executing. */
  private fold(m: { sid: string; msgs: Msg[] }): void {
    const run = this.runs.get(m.sid)
    if (run?.current) run.merges.push(m)
    else m.msgs.forEach((x) => this.ctx.msgs.append(m.sid, x))
  }
  private flushMerges(run: Run): void {
    for (const m of run.merges.splice(0)) m.msgs.forEach((x) => this.ctx.msgs.append(m.sid, x))
  }

  /** P3: a heartbeat wake. Skipped (not queued) when the Bot has any active run. */
  async heartbeat(agentId: string): Promise<boolean> {
    const agent = this.ctx.agents.get(agentId)
    if (!agent || agent.kind !== 'bot' || agent.archived || this.ctx.boot.quiet || this.hasActiveRun(agentId)) return false
    const mins = agent.proactivity?.heartbeat.everyMinutes ?? 120
    const why = `Heartbeat check (every ${mins % 60 === 0 ? `${mins / 60} h` : `${mins} min`})`
    const r = await this.sendPrompt({ agentId, messageId: uid(), text: '', initiator: 'heartbeat', why })
    return r.mode === 'started'
  }

  /** P4: may this non-user source start a new run now? Records the start. Queued behind an active run is not a new wake. */
  private allowWake(agentId: string, source: Initiator): boolean {
    const r = this.runs.get(this.chatOf(agentId))
    if (source === 'user' || (r && !r.abort.signal.aborted)) return true // a run being stopped is as good as gone
    const now = Date.now()
    const recent = (this.starts.get(agentId) ?? []).filter((t) => now - t < FLOOD_WINDOW_MS)
    // Subagent/shell results (task) are never dropped: the work is done and the result must reach the Bot.
    const why = source === 'task' || source === 'agent' ? undefined : now < (this.floodUntil.get(agentId) ?? 0) ? 'flood' : now - (this.lastWake.get(agentId) ?? 0) < WAKE_GAP_MS ? 'gap' : undefined
    if (why) {
      this.ctx.audit.log('wake_dropped', agentId, { source, why })
      return false
    }
    recent.push(now)
    this.starts.set(agentId, recent)
    if (source !== 'task' && source !== 'agent') this.lastWake.set(agentId, now) // Bot-to-Bot wakes are limited by message_bot's own rates
    if (recent.length > FLOOD_MAX && now >= (this.floodUntil.get(agentId) ?? 0)) {
      this.floodUntil.set(agentId, now + FLOOD_PAUSE_MS)
      this.ctx.audit.log('wake_flood', agentId, { starts: recent.length, pausedMs: FLOOD_PAUSE_MS })
    }
    return true
  }

  /** Insert by priority, then arrival; persist (P6). */
  private enqueue(agentId: string, run: Run, q: Queued): void {
    let i = run.queue.length
    while (i > 0 && PRIORITY[run.queue[i - 1].initiator] < PRIORITY[q.initiator]) i--
    run.queue.splice(i, 0, q)
    this.save(agentId)
  }
  private save(agentId: string): void {
    // Heartbeats are cheap to skip and are never replayed after a restart. One key per Bot: every thread's queue.
    const rows = this.runsOf(agentId).flatMap((r) => [...r.queue, ...(r.turnQ && !this.hasRow(r.sid, r.turnQ.messageId) ? [r.turnQ] : [])]).filter((q) => q.initiator !== 'heartbeat')
    if (this.ctx.boot.quiet) for (const q of rows) if (!q.resends) q.kept = true
    kvSet(this.ctx.db, `queue:${agentId}`, JSON.stringify(rows))
  }
  /** The Bot's crash marker names another thread's running turn: this turn's end must not erase it. */
  private otherThreadMarker(t: { tAgentId: string; tSessionId: string }): boolean {
    const f = JSON.parse(kvGet(this.ctx.db, `inflight:${t.tAgentId}`) || 'null') as { session?: string } | null
    return !!f?.session && f.session !== t.tSessionId
  }
  /** The turn's user row is in history: a crash from here on is resumed from it, not from the queue. */
  private hasRow(sid: string, messageId: string): boolean {
    const tag = `<msg id="${messageId}"/>`
    return !messageId || this.ctx.msgs.load(sid).some((x) => Array.isArray(x.content) && x.content.some((b) => b.type === 'text' && b.text === tag))
  }

  /** Next message to run. Messages that already waited out a turn (or a restart) merge into one turn, each ask kept distinct; a lone owner message starts at once. */
  private next(agentId: string, run: Run): Queued | undefined {
    let m = run.queue.shift()
    if (m) this.delivered(m)
    if (m?.initiator === 'user') {
      const parts = [m.text]
      while (run.waited && run.queue[0]?.initiator === 'user' && run.queue[0].sid === m.sid) { // one chat per merged turn
        const n = run.queue.shift() as Queued
        this.delivered(n)
        const images: ImageInput[] = [...(m.images ?? []), ...(n.images ?? [])]
        const atts: AttachmentRef[] = [...(m.attachments ?? []), ...(n.attachments ?? [])]
        parts.push(n.text)
        m = { ...m, merged: [...(m.merged ?? []), n.messageId], text: `${m.text}\n\n${n.text}`, images: images.length ? images : undefined, attachments: atts.length ? atts : undefined, viewing: n.viewing, mentions: [...(m.mentions ?? []), ...(n.mentions ?? [])] }
      }
      // Messages that waited behind a turn: each ask stays distinct so none is skipped.
      if (run.waited && parts.length > 1) m = { ...m, text: `The owner sent ${parts.length} messages while you were busy. Do every one of them:\n\n${parts.map((x, i) => `Message ${i + 1}:\n${x}`).join('\n\n')}` }
    }
    run.turnQ = m // save() keeps it in the persisted queue until its history row exists
    this.save(agentId)
    return m
  }

  /** A Stop kept this message in the chat but it will never reach the Bot: the bubble says "Not sent". */
  private unsent(q: Queued): void {
    if (q.initiator !== 'user') return
    this.unsteer(q)
    this.release(q)
    this.ctx.tx.update(q.messageId, { unsent: true })
  }

  /** This message left the queue (a turn takes it up, or a Stop drops it): its bubble is a normal one. */
  private release(q: Queued): void {
    if (!q.held) return
    q.held = false
    const e = this.ctx.tx.get(q.messageId)
    this.ctx.tx.update(q.messageId, { queued: false, ...(e ? { deliveredSeq: this.ctx.tx.lastSeq(e.agentId) } : {}) }) // where it lands in the transcript: later updates (reactions) must not move it
  }

  /** The model is about to read this message (a turn takes it up, or a steer lands at a boundary): its bubble stops waiting and sits after the entry that was newest then (`deliveredSeq`), where the model met it. */
  private delivered(q: Queued): void {
    const was = q.held || q.steer
    q.held = false
    q.steer = false
    const e = this.ctx.tx.get(q.messageId)
    const unsteered = e?.body.kind === 'user_message' && e.body.steering === false // a steer a restart made an ordinary message
    if (!was && !q.placed && !unsteered) return // it never waited
    // Send now placed it already: it stays where the owner sent it, and only gets the mark.
    this.ctx.tx.update(q.messageId, { queued: false, steering: false, read: true, ...(e && was && !q.placed ? { deliveredSeq: this.ctx.tx.lastSeq(e.agentId) } : {}) })
  }

  /** Send now: the owner's bubble stops waiting at once and sits after the entry that is newest now, a normal bubble on every client. The queue still holds the message as a steer that cuts the step in flight; a Stop before it is read marks it Not sent. */
  private sentNow(q: Queued): void {
    q.held = false
    q.steer = true
    q.now = true
    if (q.placed) return
    q.placed = true
    const e = this.ctx.tx.get(q.messageId)
    this.ctx.tx.update(q.messageId, { queued: false, steering: false, ...(e ? { deliveredSeq: this.ctx.tx.lastSeq(e.agentId) } : {}) })
  }

  /** A steer that did not make it into its turn is an ordinary message now: drop the chip. */
  private unsteer(q: Queued): void {
    if (!q.steer) return
    q.steer = false
    this.ctx.tx.update(q.messageId, { steering: false })
  }

  /** The turn's boundary: remove this Bot's pending steers from the queue and turn them into model content, oldest first. `'now'`: only the send-now ones (the step's tool calls have not run yet). */
  private async takeSteers(t: Target, run: Run, read: string[], when?: 'now'): Promise<Content | undefined> {
    const mine = run.queue.filter((q) => q.steer && (when !== 'now' || q.now))
    if (!mine.length) return undefined
    read.push(...mine.map((q) => q.messageId))
    run.queue = run.queue.filter((q) => !mine.includes(q))
    this.save(t.tAgentId)
    this.ctx.approvals.clearSteers(t.tAgentId, t.mSessionId)
    return this.steerContent(t, mine)
  }
  /** One block group per message, each framed the way Claude Code frames a message typed mid-turn, so several stay distinct and in order. */
  private async steerContent(t: Target, mine: Queued[]): Promise<Content | undefined> {
    if (!mine.length) return undefined
    this.steerRead(t.mSessionId)
    for (const q of mine) this.delivered(q) // all at once, before any attachment loads: they left the queue together, and one still marked waiting would look lost (`settleWaiting`)
    const out: Content = []
    for (const [i, q] of mine.entries()) {
      if (this.ctx.approvals.wasTold(q.messageId)) continue // the model already read it in a declined card's note
      const att = await this.attachmentContent(agentForTurn(this.ctx, t.agent, t.tSessionId), q.attachments)
      out.push({ type: 'text' as const, text: contextLine(this.ctx.settings.timezone()) }, { type: 'text' as const, text: mine.length > 1 ? `${STEER_HEAD} (${i + 1} of ${mine.length})` : STEER_HEAD }, ...(q.images ?? []).map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType as 'image/png', data: i.dataBase64 } })), ...(att?.history ?? []), ...(att?.native.filter((b) => b.type === 'image') ?? []), ...(q.preface ? [{ type: 'text' as const, text: q.preface }] : []), { type: 'text', text: q.text }) // a steered picture is seen now (history alone holds only its note)
    }
    if (out.length) out.push({ type: 'text', text: STEER_NOTE })
    return out
  }

  /** Message ids the owner stopped before the send reached this server. */
  private stoppedIds = new Map<string, number>()

  /** Abort the stream and running tools of every turn (main and side) and drop queued messages, in every thread; with `chat`, only that thread's. With `messageId`: stop only the turn answering that message. */
  /** The owner acts on one of their messages waiting behind a running turn: "now" delivers it into that turn as a steer, "cancel" keeps it in the chat marked Not sent. False when it is no longer waiting (a turn took it up). */
  async queued(agentId: string, messageId: string, action: 'now' | 'cancel' | 'edit' | 'remove'): Promise<boolean> {
    const agent = this.ctx.agents.get(agentId)
    if (!agent) return false
    for (const run of this.runsOf(agentId)) {
      const i = run.queue.findIndex((q) => q.messageId === messageId && q.initiator === 'user')
      if (i < 0) continue
      const waiting = run.queue[i]!
      if (action === 'edit' || action === 'remove') { // withdrawn synchronously: either it is still in the queue (nothing has read it) or it is gone and the caller is told "already sent"
        if (this.ctx.approvals.isTold(messageId)) return false // a declined card's note already carried the words to the model
        run.queue.splice(i, 1)
        this.ctx.approvals.withdrawSteer(agentId, messageId)
        this.unsteer(waiting)
        this.release(waiting)
        this.ctx.tx.update(messageId, { withdrawn: true, queued: false, steering: false })
        this.steerGone(run)
        this.save(agentId) // queue:<agentId> in kv drops it too
        this.changed(agentId)
        return true
      }
      if (waiting.steer && action === 'now') { // already typed into the running turn: just cut the step in flight so it is read now
        const cut = !waiting.now
        this.sentNow(waiting)
        this.save(agentId)
        if (cut) this.abortSteer(run.sid, agentId, true)
        return true
      }
      const q = run.queue.splice(i, 1)[0]!
      this.save(agentId)
      if (action === 'cancel') { this.ctx.approvals.withdrawSteer(agentId, messageId); this.unsent(q); this.steerGone(run); this.changed(agentId); return true }
      this.sentNow(q) // "Send now": it cuts the step in flight too
      await this.place(agent, q, []) // the turn ended meanwhile: place() makes it an ordinary message and starts it
      return true
    }
    if (this.ctx.tx.get(messageId)?.agentId === agentId) this.settleWaiting(agentId, messageId) // no run holds it: nothing to send, and a bubble still marked waiting is stale
    return false
  }

  /** Taken over from a preempted run while the new send waits for it to unwind: in no queue for a moment, still going to run. */
  private carried = new Set<string>()
  /**
   * Owner messages still marked waiting (`queued`/`steering`) that no run holds: nothing will ever clear them, and Send now has nothing to send. One the model met becomes a normal bubble, one it never did says Not sent.
   * A send in progress is never caught here: a message is marked waiting in the same synchronous step that puts it in its run's queue.
   */
  private settleWaiting(agentId?: string, only?: string): void {
    const held = new Set([...this.carried, ...[...this.runs.values()].flatMap((r) => [...r.queue, ...(r.turnQ ? [r.turnQ] : [])].map((q) => q.messageId))])
    const stale = this.ctx.tx.waitingMessages(agentId).filter((e) => !held.has(e.entryId) && (!only || e.entryId === only))
    for (const e of stale) this.ctx.tx.update(e.entryId, { queued: false, steering: false, ...(this.wasRead(e) ? { read: true } : { unsent: true }) })
    if (stale.length) this.ctx.audit.log('waiting_settled', agentId, { n: stale.length })
  }
  /** By message id only, never by its words (a short "yes" is said more than once): the mark `delivered()` leaves on the entry, which outlasts a compacted or cut history; its id in the history (the turn's own message); a declined card's note that carried it. */
  private wasRead(e: Entry): boolean {
    return (e.body.kind === 'user_message' && !!e.body.read) || this.hasRow(e.sessionId, e.entryId) || this.ctx.approvals.isTold(e.entryId)
  }

  /** ⌘Enter on an empty box: everything the owner has waiting for the running turn (steers not read yet, and messages held behind it) goes in now, cutting the model step in flight. Returns how many. Idle: 0. */
  sendNow(agentId: string, chat?: string): number {
    const agent = this.ctx.agents.get(agentId)
    if (!agent) return 0
    let n = 0
    for (const run of this.runsOf(agentId)) {
      if ((chat && run.sid !== chat) || !this.mainLive(run.sid)) continue
      const hit = run.queue.filter((q) => q.initiator === 'user' && !q.now)
      for (const q of hit) {
        this.sentNow(q)
        this.ctx.approvals.steer(agentId, { id: q.messageId, text: q.text }, run.sid)
        this.onSteer(agent, run.turnAt, q, run.sid)
      }
      if (!hit.length) continue
      n += hit.length
      this.save(agentId)
      this.abortSteer(run.sid, agentId, true)
    }
    return n
  }

  interrupt(agentId: string, messageId?: string, chat?: string, pending?: string[]): boolean {
    // Sends the client has in flight that this server has not seen yet: when one lands it is kept in the transcript but starts no turn (a Stop must not be lost to the race).
    const now = Date.now()
    for (const [id, at] of this.stoppedIds) if (now - at > STOP_TTL_MS) this.stoppedIds.delete(id)
    for (const id of pending ?? []) if (!this.ctx.tx.get(id)) this.stoppedIds.set(id, now)
    const driver = this.ctx.plugins.threadDriver(agentId)
    if (driver) return driver.threads!.interrupt(this.ctx, agentId)
    const mine = (sid: string) => !chat || sid === chat || sid.startsWith(`${chat}~`)
    const runs = this.runsOf(agentId).filter((r) => mine(r.sid))
    let workers = 0
    // Workers belong to the Bot, not a thread: a thread's Stop ends them only when no other thread is still running.
    if (!messageId && (!chat || this.runsOf(agentId).every((r) => r.sid === chat))) workers = this.stopWorkers(agentId)
    const sides = [...(this.sides.get(agentId) ?? [])].filter((s) => mine(s.sid))
    if (!messageId) this.ctx.approvals.stopFor(agentId, chat) // cards restored after a restart have no abort signal
    if (messageId) {
      const ac = sides.find((s) => s.messageId === messageId)?.ac ?? runs.find((r) => r.turn?.messageId === messageId)?.turn?.ac
      if (!ac || ac.signal.aborted) return false
      ac.abort()
      return true
    }
    for (const s of sides) s.ac.abort()
    const auxed = chat ? [] : [...(this.aux.get(agentId) ?? [])]
    for (const a of auxed) a.abort()
    if (!runs.length) { if (!chat) kvSet(this.ctx.db, `queue:${agentId}`, '[]'); return auxed.length > 0 || sides.length > 0 || workers > 0 } // L6: nothing may replay after a restart
    for (const run of runs) {
      setStopped(this.ctx.db, agentId, run.sid, true)
      for (const m of this.ctx.plugins.list()) { try { m.onInterrupt?.(this.ctx, { agentId, sessionId: run.sid, dropped: run.queue.flatMap((q) => (q.from ? [q.from] : [])) }) } catch (e) { log.error('plugin', `[plugin ${m.id}] onInterrupt failed: ${errMsg(e)}`) } }
      run.queue.forEach((q) => this.unsteer(q))
      this.ctx.approvals.clearSteers(agentId, chat ? run.sid : undefined)
      // A worker result dropped here is not replayed (L6), but the owner is told it arrived and where it is.
      const agent = this.ctx.agents.get(agentId)
      const unsent: { sid: string }[] = []
      if (agent) for (const q of run.queue) {
        if (q.initiator === 'task') this.ctx.tx.add(agentId, run.sid, { kind: 'notice', text: `A result arrived while the Bot was stopped and was not passed on: ${q.why ?? 'a background job finished'}. ${droppedResultPlace(q.why)}` })
        else if (q.initiator === 'user') { this.unsent(q); unsent.push({ sid: q.sid ?? run.sid }) } // the chat the message was sent in
      }
      for (const n of stopNotices(unsent)) this.ctx.tx.add(agentId, n.sid, { kind: 'notice', text: n.text })
      run.queue.length = 0
      run.abort.abort()
    }
    this.save(agentId)
    return true
  }

  /** Stop a Bot: its running tasks (background workers, plugin-owned runs, shell jobs) and isolated routine runs. Their parked approval cards end 'interrupted' through the aborted signals. */
  private stopWorkers(agentId: string): number {
    let n = 0
    for (const [ac, id] of this.isolated) if (id === agentId && !ac.signal.aborted) { ac.abort(); n++ }
    // Not shell jobs or Claude Code sessions (their plugin owns those): background workers, then plugin-owned runs (haltAgent).
    for (const t of this.ctx.tasks.list(agentId)) if (t.status === 'running' && t.kind === 'subagent' && this.ctx.tasks.cancel(t.id)) n++
    for (const p of this.ctx.plugins.list()) {
      try { n += Number(p.haltAgent?.(this.ctx, agentId)) || 0 } catch (e) { log.error('plugin', `[plugin ${p.id}] haltAgent failed: ${errMsg(e)}`) }
    }
    return n
  }

  /** H7 kill switch: stop every run. */
  interruptAll(): number {
    for (const a of this.isolated.keys()) a.abort()
    for (const set of this.aux.values()) for (const a of set) a.abort()
    let halted = 0
    for (const p of this.ctx.plugins.list()) {
      // One plugin failing must not break Stop all: every hook is isolated and logged. A Promise is not awaited (Stop all stays immediate); a rejection is logged.
      const guard = (what: string, f: () => unknown): unknown => {
        const bad = (e: unknown) => log.error('plugin', `[plugin ${p.id}] ${what} failed: ${errMsg(e)}`)
        try { const r = f(); if (r instanceof Promise) { r.catch(bad); return undefined } return r } catch (e) { bad(e); return undefined }
      }
      guard('threads.interruptAll', () => p.threads?.interruptAll?.(this.ctx))
      halted += Number(guard('halt', () => p.halt?.(this.ctx))) || 0
    }
    halted += abortJobs(this.ctx)
    const busy = new Set([...[...this.runs.values()].map((r) => r.agentId), ...this.sides.keys()])
    let n = halted + [...busy].filter((id) => this.interrupt(id)).length
    // L4: workers of an idle Bot too, and shell jobs (a halt stops everything; a per-Bot Stop leaves jobs running).
    for (const a of this.ctx.agents.list()) if (!busy.has(a.id)) n += this.stopWorkers(a.id)
    return n + this.ctx.tasks.cancelJobs()
  }

  /**
   * A fresh one-shot session for a triggered routine: never the Bot's main session, never queued, no user_message.
   * Quiet (no assistant text, no status change); the owner hears about it only through the `extraTools` it is given.
   */
  async runIsolated(o: { agent: Agent; text: string; /** The routine's own instruction (without the run's payload), for the Auto check. */ task?: string; taskAuthor?: 'owner' | 'bot'; wrapAs: string; why: string; routine: { id: string; runId: string }; tools?: ToolDef[]; /** Gets the actions whose approval card expired unanswered during the run (plugins can't reach approvals). */ onExpired?: (labels: string[]) => void; /** Aborting it stops this run only. */ signal?: AbortSignal; /** Called when the run was aborted by anything but `signal` (Stop, halt). */ onStopped?: () => void }): Promise<string> {
    const { ctx } = this
    const scope = `rt:${o.routine.id}` // hidden transcript scope for this routine's tool cards
    const sid = `${scope}:${o.routine.runId}`
    const ac = new AbortController()
    this.isolated.set(ac, o.agent.id)
    const own = () => ac.abort()
    if (o.signal?.aborted) ac.abort(); else o.signal?.addEventListener('abort', own, { once: true })
    ctx.msgs.append(sid, { role: 'user', content: [{ type: 'text', text: contextLine(ctx.settings.timezone()) }, { type: 'text', text: wrapRoutinePayload(o.wrapAs, o.text) }] })
    try {
      return await this.runConversation({
        t: { agent: o.agent, tAgentId: scope, tSessionId: scope, mSessionId: sid },
        signal: ac.signal, quiet: true, source: 'routine', why: o.why, untrusted: true, routine: o.routine, extraTools: o.tools, child: false, ...(o.task ? { task: o.task, taskAuthor: o.taskAuthor ?? 'bot' } : {}), // the routines plugin states who last wrote the prompt; anything unstated is a Bot's
      })
    } finally {
      o.onExpired?.(ctx.approvals.takeExpired(sid))
      o.signal?.removeEventListener('abort', own)
      if (ac.signal.aborted && !o.signal?.aborted) o.onStopped?.()
      this.isolated.delete(ac)
      ctx.msgs.clear(sid)
      this.snapshots.delete(sid)
    }
  }

  /** Resolves when the agent has no active run (tests). */
  async idle(agentId: string): Promise<void> {
    while (this.hasActiveRun(agentId) || this.sides.has(agentId)) await Promise.all([...this.runsOf(agentId).map((r) => r.done), ...[...(this.sides.get(agentId) ?? [])].map((s) => s.done)])
  }

  /** P8: warm the prompt cache with the Bot's real prefix (tools + system). Debounced to once per 4 min; pointless while a run keeps it warm. */
  async prewarm(agentId: string): Promise<{ warmed: boolean }> {
    const { ctx } = this
    const agent = ctx.agents.get(agentId)
    if (!agent) throw new HttpError(404, 'No such agent')
    const now = Date.now()
    const view = agent.kind === 'bot' ? agentForTurn(ctx, agent, agent.currentSessionId) : agent // this chat's own model and effort
    if (agent.kind !== 'bot' || !ctx.claude.prewarm || !warmable(providerOf(ctx.settings.modelFor(view))) || this.hasActiveRun(agentId) || now - (this.warmed.get(agentId) ?? 0) < PREWARM_MS) return { warmed: false }
    this.warmed.set(agentId, now)
    const settings = ctx.settings.get()
    try {
      const snap = this.snapshotFor(view, agent.currentSessionId) // once: tools and system must come from the same snapshot, buildSystem awaits
      const warm = [{ role: 'user' as const, content: 'warmup' }]
      await ctx.claude.prewarm({
        model: ctx.settings.modelFor(view),
        system: await buildSystem(ctx, view, snap),
        messages: warm,
        tools: snap.params,
        effort: view.effort ?? settings.effort,
        thinkingDisplay: settings.loop.thinkingDisplay,
        compaction: compactionOf(ctx, view, agent.currentSessionId, ctx.settings.contextFor(view).compaction, warm),
        agentId,
      })
      return { warmed: true }
    } catch (e) {
      ctx.audit.log('prewarm_failed', agentId, { error: errMsg(e) })
      return { warmed: false }
    }
  }

  /** L1: the session's tool snapshot. Called once per turn: identical params reuse the stored object, so requests stay byte-identical. */
  private snapshotFor(agent: Agent, mSessionId: string, o: { child?: boolean; only?: string[]; extra?: ToolDef[]; hint?: string } = {}): Snapshot {
    const snap = buildSnapshot(this.ctx, agent, { ...o, hint: o.hint ?? userHint(this.ctx, mSessionId), provider: providerOf(this.ctx.settings.modelFor(agent, mSessionId)), model: this.ctx.settings.modelFor(agent, mSessionId), session: mSessionId })
    const key = JSON.stringify(snap.params)
    const prev = this.snapshots.get(mSessionId)
    if (prev?.key === key) return prev.snap
    this.snapshots.set(mSessionId, { key, snap })
    return snap
  }

  /**
   * P6: after a restart, resume Bots whose turn was in flight (history ends with an unanswered user message or dangling tool_use)
   * and restore queued messages. Completed tools are never re-run; their recorded results are reused.
   */
  resume(): void {
    const { ctx } = this
    const gate = this.bootGate
    for (const agent of ctx.agents.list()) {
      if (this.hasActiveRun(agent.id)) continue
      const queue = (JSON.parse(kvGet(ctx.db, `queue:${agent.id}`) ?? '[]') as Queued[]).filter((q) => q.initiator !== 'heartbeat' && (!q.sid || q.sid === agent.currentSessionId || q.kept) && !(q.messageId && this.hasRow(q.sid ?? agent.currentSessionId, q.messageId))) // a message queued in another chat is not run again from here, unless a stop or a hold made it wait; one whose history row exists is the interrupted turn itself, resumed below (the queue is saved before the row is written, not after)
      queue.forEach((q) => this.unsteer(q)) // a steer pending at the restart runs as a normal queued message
      const left = this.interruptedOf(agent)
      // A turn parked on a restored approval card waits for the owner's answer (which resumes it). An answered card is the owner's Resume: holdResume does not hold it.
      // Otherwise a plugin may hold the interrupted turn for the owner (resumeHeld runs it later); queued messages still restore.
      const waiting = !!left && ctx.approvals.hasRevived(agent.currentSessionId)
      const replay = !!left && !waiting && ctx.approvals.hasReplay(agent.currentSessionId)
      const held = !!left && (waiting || (!replay && ctx.plugins.list().some((p) => { try { return p.holdResume?.(ctx, agent, left) === true } catch { return false } })))
      if (!queue.length && (!left || held)) continue
      // One run per thread: each restored message goes back to the chat it was sent in; the interrupted turn is in the open one.
      const by = new Map<string, Queued[]>()
      if (left && !held) by.set(agent.currentSessionId, [])
      for (const q of queue) by.set(q.sid ?? agent.currentSessionId, [...(by.get(q.sid ?? agent.currentSessionId) ?? []), q])
      for (const [sid, qs] of by) {
        const run = new Run(agent.id, sid)
        run.queue = qs
        run.waited = true // restored messages are all pending
        if (left && !held && sid === agent.currentSessionId) run.resume = { source: resumeSource(left.source, replay), ...(left.source === 'user' ? { plain: true } : {}), ...(left.scripted ? { scripted: true } : {}) }
        this.runs.set(sid, run)
      }
      if (left) { if (held) ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'notice', text: 'The app restarted while the Bot was working. That turn was interrupted and is waiting for you.', msg: msgOf('The app restarted while the Bot was working. That turn was interrupted and is waiting for you.') }); else emitNotice(ctx, agent.id, agent.currentSessionId, msgOf('The app restarted while the Bot was working. That turn was interrupted; the Bot is picking it up again.')) } // waiting on the owner stays in the chat; the rest is a toast
      ctx.audit.log('resume', agent.id, { queued: queue.length, inflight: left?.kind === 'turn', held })
      for (const run of this.runsOf(agent.id)) run.done = gate ? gate.then(() => this.drain(agent.id, run)) : this.drain(agent.id, run)
    }
    // A bubble still marked waiting that no restored queue holds (queued in another chat, or the restart hit before it was saved) will never be read: say so instead of leaving it Queued for ever.
    this.settleWaiting()
  }

  /** Resumed turns are registered at once (so nothing replaces their Run) but only start once the returned `open` is called: a plugin's model client exists only after plugins start, and a turn resumed before that failed for want of a model client. */
  private bootGate?: Promise<void>
  holdResumes(): () => void {
    let open!: () => void
    this.bootGate = new Promise<void>((r) => { open = () => { this.bootGate = undefined; r() } })
    return open
  }
  /** While the server is on hold or stopping, a run waits for the gate, or for a Stop: the chat it holds must not stay blocked. Its messages are in the stored queue, so a gate that never opens loses nothing. */
  private parked(run: Run): Promise<void> {
    this.save(run.agentId) // no turn will: a new run was not there yet when `enqueue` saved, and one that ends its turn has messages from before the stop
    return Promise.race([this.bootGate, new Promise<void>((r) => run.abort.signal.addEventListener('abort', () => r(), { once: true }))])
  }
  /** Is a turn running (any Bot's, a routine's, an invited reply)? Runs that only wait do not count. */
  working(): boolean {
    return this.live.size > 0 || this.sides.size > 0 || this.isolated.size > 0 || [...this.aux.values()].some((s) => s.size > 0) || [...this.runs.values()].some((r) => !!r.current)
  }

  /** What a restart left unfinished for a Bot: an unanswered turn, or a checkpoint plan with a next step. */
  private interruptedOf(agent: Agent): { source: Initiator; kind: 'turn' | 'plan'; scripted?: true } | undefined {
    const { ctx } = this
    const f = JSON.parse(kvGet(ctx.db, `inflight:${agent.id}`) || 'null') as { session: string; source: Initiator; scripted?: true; step?: string } | null
    const last = agent.kind === 'bot' && f?.session === agent.currentSessionId ? ctx.msgs.last(agent.currentSessionId) : undefined
    const unanswered = !!last && (last.role === 'user' || (Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_use')))
    const scripted = f?.scripted ? { scripted: true as const } : {}
    if (unanswered && f) return { source: f.source, kind: 'turn', ...scripted }
    const cp = loadCheckpoint(ctx.db, agent.id)
    // A4: only a turn that died with the plan open (its inflight marker is still there) is resumed; one that ended on its own is not.
    return f && f.session === agent.currentSessionId && cp && cp.sessionId === agent.currentSessionId && nextStep(cp.todos) ? { source: cp.source, kind: 'plan', ...scripted } : undefined
  }

  /** Runs the turn a `holdResume` plugin held at boot. False when the Bot is busy or has nothing left to resume. */
  resumeHeld(agentId: string, resumedBy?: 'owner'): boolean {
    const agent = this.ctx.agents.get(agentId)
    const left = agent && !this.runs.has(agent.currentSessionId) ? this.interruptedOf(agent) : undefined
    if (!left) return false
    const run = new Run(agentId, agent!.currentSessionId)
    run.resume = { source: resumeSource(left.source, resumedBy === 'owner'), ...(left.source === 'user' ? { plain: true } : {}), ...(left.scripted ? { scripted: true } : {}) }
    this.runs.set(run.sid, run)
    this.ctx.audit.log('resume', agentId, { queued: 0, inflight: left.kind === 'turn', held: 'released' })
    run.done = this.ctx.boot.quiet ? this.parked(run).then(() => this.drain(agentId, run)) : this.drain(agentId, run)
    return true
  }

  private drain(agentId: string, run: Run): Promise<void> { return this.drainRun(agentId, run) }

  private async drainRun(agentId: string, run: Run): Promise<void> {
    const { ctx } = this
    const detached = () => this.runs.has(run.sid) && this.runs.get(run.sid) !== run
    try {
      if (run.resume) {
        const agent = ctx.agents.get(agentId)
        if (agent) {
          run.current = run.resume.source
          const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
          const read: string[] = []
          await this.runTurn(t, undefined, run.abort.signal, run.resume.source, { ...(run.resume.plain ? { plain: true } : {}), ...(run.resume.inheritSources?.length ? { inheritSources: run.resume.inheritSources } : {}), ...(run.resume.scripted ? { scripted: true } : {}), ...(run.resume.source === 'user' ? { read, steer: (when) => this.takeSteers(t, run, read, when) } : {}) })
          run.current = undefined
        }
        if (ctx.boot.quiet && run.queue.length) await this.parked(run)
      }
      for (let m = run.abort.signal.aborted ? undefined : this.next(agentId, run); m; m = run.abort.signal.aborted ? undefined : this.next(agentId, run)) {
        const agent = ctx.agents.get(agentId)
        if (!agent) break
        run.current = m.initiator
        run.turnQ = m
        run.turnAt = Date.now()
        // A per-turn signal (linked to the run's): Stop on one message aborts this turn without clearing the queue.
        const ac = new AbortController()
        run.turnSignal = ac.signal
        const link = () => ac.abort()
        if (run.abort.signal.aborted) ac.abort()
        else run.abort.signal.addEventListener('abort', link, { once: true })
        const sid = run.sid // a run serves one chat: an owner message runs in the chat it was sent in
        ctx.approvals.clearSteers(agentId, sid) // a steer that missed its turn is this message now; it must not decline this turn's own cards
        this.steerRead(sid)
        if (m.initiator === 'user') {
          run.turn = { messageId: m.messageId, text: m.text, ac, sid }
          run.turnStartLen = ctx.msgs.load(sid).length
          this.answering(agentId, m.messageId, true)
        }
        try {
          if (m.turnModel) ctx.settings.setTurnModel(agentId, sid, m.turnModel, m.turnModelBy)
          if (m.initiator === 'heartbeat') await runHeartbeat(ctx, this, agent, ac.signal, m.why ?? 'Heartbeat check').catch((e) => log.error('loop', `[loop] heartbeat failed: ${errMsg(e)}`)) // a throw here would end the drain and drop every wake queued behind it
          else {
            const t = { agent, tAgentId: agent.id, tSessionId: sid, mSessionId: sid }
            const read = [m.messageId, ...(m.merged ?? [])]
            const text = await this.runTurn(t, m, ac.signal, m.initiator, { why: m.why, ...(m.plain ? { plain: true } : {}), ...(m.initiator === 'user' ? { read, steer: (when) => this.takeSteers(t, run, read, when) } : {}) })
            if (!ac.signal.aborted) this.afterTurn(agent, m, text, this.takeSources(t.mSessionId), t.mSessionId, read)
          }
        } finally {
          run.abort.signal.removeEventListener('abort', link)
          if (!detached()) this.steerRead(sid) // a detached run's flags belong to the newer run
          if (run.turn) this.answering(agentId, run.turn.messageId, false)
          run.current = run.turn = run.turnStartLen = run.turnQ = undefined
          run.waited = true
          if (!detached()) this.flushMerges(run)
          if (!detached()) ctx.settings.setTurnModel(agentId, sid, null)
        }
        if (ctx.boot.quiet && run.queue.length) await this.parked(run) // what waited behind this turn runs after the restart
      }
    } finally {
      // L10: a detached run's held side exchanges go to the newer run, which appends them at a turn boundary; writing them now could land between a tool_use and its tool_result.
      if (detached()) this.runs.get(run.sid)!.merges.push(...run.merges.splice(0))
      else this.flushMerges(run)
      // L10: a run that was detached (a tool ignored its abort) must not touch what the Bot's newer run owns.
      if (!detached()) {
        ctx.settings.setTurnModel(agentId, run.sid, null)
        if (this.runs.get(run.sid) === run) this.runs.delete(run.sid)
        this.ctx.approvals.clearSteers(agentId, run.sid)
        for (const q of run.queue.splice(0)) this.unsent(q) // L6: nothing left behind an ended run (a Stop, a failed drain) replays at the next boot; its bubbles say Not sent
        this.save(agentId)
        this.settleWaiting(agentId) // no bubble may go on waiting for a run that is gone
        if (!this.sides.has(agentId) && !this.hasActiveRun(agentId)) ctx.agents.setStatus(agentId, 'idle') // a side turn or another thread still running keeps the Bot busy
        this.changed(agentId)
      }
    }
  }

  /** Plugins hear that a Bot finished a turn in its own chat (replies to Bot-to-Bot messages, @mention invites). */
  private afterTurn(agent: Agent, m: Queued, text: string, sources: string[], mSessionId: string, read: string[] = []): void {
    const oc = this.outcomes.get(mSessionId)
    this.outcomes.delete(mSessionId)
    for (const p of this.ctx.plugins.list()) {
      try { p.turnDone?.(this.ctx, { agentId: agent.id, sessionId: mSessionId, source: m.initiator, text, messageId: m.messageId, messageText: m.text, ...(read.length > 1 ? { read: [...read] } : {}), mentions: m.mentions, from: m.from, ...(sources.length ? { sources } : {}), ...(this.chatTaint.get(mSessionId)?.size ? { chatSources: [...this.chatTaint.get(mSessionId)!] } : {}), ...(oc ? { outcome: oc.outcome, outcomeReasons: oc.reasons, tools: oc.tools } : {}) }) } catch (e) { log.error('plugin', `[plugin ${p.id}] turnDone failed: ${errMsg(e)}`) }
    }
  }

  /** Work done for a Bot outside its queue (an invited reply in its chat) that Stop and the kill switch must also end. */
  trackAux(agentId: string): { signal: AbortSignal; end(): void } {
    const ac = new AbortController()
    const set = this.aux.get(agentId) ?? this.aux.set(agentId, new Set()).get(agentId)!
    set.add(ac)
    return { signal: ac.signal, end: () => set.delete(ac) }
  }

  /**
   * One turn of a Bot over `t` (its own chat, or a thread a plugin drives): appends the message, runs the tool loop, posts an error card on failure.
   * `m` undefined = resume an unanswered turn after a restart (history already ends with the user message). Returns the final text.
   */
  async runTurn(
    t: Target, m: { messageId?: string; replyTo?: string; parallel?: string; text: string; images?: ImageInput[]; attachments?: AttachmentRef[]; wrapAs?: string; viewing?: ViewingRef; note?: string; preface?: string; from?: BotFrom; chain?: number; inheritSources?: string[]; scripted?: boolean; mentions?: MentionChip[]; keepPlan?: boolean; rerun?: boolean; reportsWork?: boolean } | undefined,
    signal: AbortSignal, source: Initiator, o: Pick<ConversationOpts, 'model' | 'why' | 'plain' | 'hold' | 'extraTools' | 'thread' | 'effort' | 'steer' | 'read' | 'chain' | 'inheritSources' | 'scripted'> = {},
  ): Promise<string> {
    const { ctx } = this
    const inflight = `inflight:${t.tAgentId}`
    const side = t.mSessionId.includes('~p') // a side turn must not touch the main turn's crash-recovery marker
    let native: ConversationOpts['native']
    let system: SystemBlock[] | undefined
    let hint: string | undefined
    const noteItems: ManifestItem[] = []
    const ids = [...new Set([t.agent.id, t.tAgentId])]
    for (const id of ids) this.live.set(id, (this.live.get(id) ?? 0) + 1)
    try {
      if (m) ctx.approvals.dropRevived(t.mSessionId, 'The owner sent a new message first.') // a restored card is declined by the next message, like a live one
      if (m || !ctx.approvals.replayFor(t.mSessionId)) ctx.msgs.repair(t.mSessionId, (id) => this.recorded(id), m ? undefined : 'Interrupted by restart') // an approved call is replayed by converse, not answered here
      if (m && t.mSessionId === t.agent.currentSessionId && !m.keepPlan) clearCheckpoint(ctx.db, t.agent.id)
      else if (!m || m.keepPlan) setStopped(ctx.db, t.agent.id, t.mSessionId, false) // a resume or a retry/replan carries the plan on
      if (!m) {
        const cp = loadCheckpoint(ctx.db, t.agent.id)
        if (cp && cp.sessionId === t.mSessionId && nextStep(cp.todos)) ctx.msgs.appendNote(t.mSessionId, resumeNote(cp))
        const memo = loadMemo(ctx.db, t.mSessionId)
        const block = memo && resumeBlock(memo, Date.now(), true)
        if (block) ctx.msgs.appendNote(t.mSessionId, block)
      }
      const step = nextStep(loadCheckpoint(ctx.db, t.agent.id)?.todos ?? [])
      if (!side) kvSet(ctx.db, inflight, JSON.stringify({ session: t.tSessionId, source, ...(m?.scripted || o.scripted ? { scripted: true } : {}), ...(step ? { step: step.id } : {}) }))
      if (m) {
        const again = m.rerun && ctx.msgs.load(t.mSessionId).some((x) => Array.isArray(x.content) && x.content.some((b) => b.type === 'text' && b.text === `<msg id="${m.messageId}"/>`))
        const body = again ? RERUN_NOTE : m.wrapAs ? wrapRoutinePayload(m.wrapAs, m.text) : bodyOf(m) // H10
        const notices = ctx.suggestions.takeNotices(t.agent.id) // S2: "Owner accepted: ..." since the last turn
        // Plugin `notes` (owner-started turns only; `wakeNotes` on a turn that reports ended or stalled background work) run with attachment reads. The prompt is built after, so a note can land in it. The tool snapshot does not exist yet, so `has` answers true.
        const notesP = source === 'user' && m.text.trim()
          ? Promise.all(ctx.plugins.activeFor(t.agent).map(async (p) => {
            try { return await p.notes?.(ctx, t.agent, { text: m.text, t, signal, voice: m.note !== undefined, messageId: m.messageId, files: !!(m.images?.length || m.attachments?.length), owner: !m.from && !m.wrapAs && !m.scripted }, () => true) } catch (e) { log.error('plugin', `[plugin ${p.id}] notes failed: ${errMsg(e)}`); return undefined }
          }))
          : Promise.resolve((m.reportsWork ? ctx.plugins.activeFor(t.agent) : []).map((p) => {
            try { return p.wakeNotes?.(ctx, t.agent, { text: m.text, t }) } catch (e) { log.error('plugin', `[plugin ${p.id}] wakeNotes failed: ${errMsg(e)}`); return undefined }
          }))
        hint = m.text
        const where = source === 'user' && !m.from && !m.wrapAs && !m.scripted ? whereOverride(m.text) : undefined // owner-authored text only
        if (source === 'user' && !m.from && !m.wrapAs && !m.scripted) ctx.approvals.noteWhere(t.mSessionId, where)
        const view = agentForTurn(ctx, t.agent, t.tSessionId)
        const recallP = source === 'user' ? autorecall(ctx, t.agent, m.text) : Promise.resolve(undefined)
        const [notes, att] = await Promise.all([
          notesP,
          this.attachmentContent(view, m.attachments),
        ])
        system = await buildSystem(ctx, view, this.snapshotFor(view, t.mSessionId, { hint, extra: o.extraTools }), o.thread)
        // The wire swaps an image for a text note only the model sees; without this the owner never learns the model was blind to it. Once per turn, owner turns only.
        if (source === 'user' && !m.from && !m.wrapAs && (m.images?.length || att?.native.some((b) => b.type === 'image'))) {
          if (!capsOf(o.model ?? ctx.settings.modelFor(view, t.mSessionId)).vision) ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'notice', text: NO_IMAGES_NOTICE }, t.author)
        }
        const recalled = dropKnown(await recallP, system.map((b) => b.text).join('\n'))
        const noted: { text: string }[] = []
        for (const n of notes) if (n) { noted.push({ text: n.text }); noteItems.push(...(n.items ?? [])) }
        if (recalled) noteItems.push(...recalled.items)
        const head: Content = [
          { type: 'text', text: contextLine(ctx.settings.timezone(), new Date(), loadMemo(ctx.db, t.mSessionId)?.updatedAt) },
          ...(recalled ? [{ type: 'text' as const, text: recalled.text }] : []),
          ...(skipOf(ctx, t, source) ? [{ type: 'text' as const, text: SKIP_LINE }] : []), // same condition the gate uses for skip
          ...jobBlocks(ctx.tasks.list(t.agent.id)),
          ...(m.messageId ? [{ type: 'text' as const, text: `<msg id="${m.messageId}"/>` }] : []),
          ...this.replyNote(m.replyTo),
          ...(where ? [{ type: 'text' as const, text: `<where>${where === 'mac' ? "The owner said to work on their own (local) computer this turn: use the host_* tools on the local computer named in Your computers." : "The owner said to work on your computer only this turn: use box_* tools, not host_* tools."}</where>` }] : []),
          ...(m.parallel ? [{ type: 'text' as const, text: m.parallel }] : []),
          ...this.viewingNote(t.agent, m.viewing).map((n) => ({ type: 'text' as const, text: `<viewing>${n}</viewing>` })),
          ...(m.preface ? [{ type: 'text' as const, text: m.preface }] : []),
          ...(m.note !== undefined ? [{ type: 'text' as const, text: m.note }] : []),
          ...notices.map((n) => ({ type: 'text' as const, text: `<notice>${n}</notice>` })),
          ...noted.map((n) => ({ type: 'text' as const, text: n.text })),
          ...this.resumeHead(t.mSessionId),
          ...(m.images ?? []).map((i) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: i.mediaType as 'image/png', data: i.dataBase64 },
          })),
        ]
        const tail: Content = [{ type: 'text', text: body }]
        // Attachments: `native` is what this turn's request carries (a PDF as a document block for models that read them); only `history` is stored and replayed.
        this.put(signal, t.mSessionId, { role: 'user', content: [...head, ...(att?.history ?? []), ...tail] })
        if (att) native = { at: ctx.msgs.load(t.mSessionId).length - 1, content: [...head, ...att.native, ...tail] }
      } else if (ctx.msgs.last(t.mSessionId)?.role !== 'user' && !ctx.approvals.replayFor(t.mSessionId)) return '' // an approved call to replay has no user turn last
      // H10/P5: routine payloads are untrusted data; a message from a tainted Bot turn carries its sources over.
      const out = await this.runConversation({ t, signal, source, native, untrusted: source === 'routine', inheritSources: this.takeUnread(t.mSessionId, m?.inheritSources), scripted: m?.scripted, chain: m?.from?.hop ?? m?.chain, noteItems, messageId: m?.messageId, mentions: m?.mentions, ...(source !== 'user' && m?.text ? { task: m.text.slice(0, 2000), taskAuthor: 'bot' as const } : {}), ...(!m || m.keepPlan ? { continuePlan: true } : {}), ...o, ...(system ? { system, hint } : {}) })
      if (m && source === 'user' && t.mSessionId === t.agent.currentSessionId) this.rememberThread(t, out.trim() || !this.quietEnd(t.mSessionId) ? m.text : '', out) // answered without words: not open work
      // A4: a turn that ended on its own leaves no plan to "resume" at the next boot (this session's only; a side turn must not drop the main turn's).
      if (!signal.aborted && loadCheckpoint(ctx.db, t.agent.id)?.sessionId === t.mSessionId) clearCheckpoint(ctx.db, t.agent.id)
      return out
    } catch (e) {
      if (signal.aborted) return ''
      const err = describeApiError(e)
      recordError(e, { source: 'loop', scope: 'turn', botId: t.tAgentId, fields: { code: err.code } }) // redacted; also logs and reaches errors.jsonl
      ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'error', message: err.message, ...(err.code ? { code: err.code } : {}) }, t.author)
      this.turnFailed(t, source, err.message, err.code, { messageId: m?.messageId, plain: o.plain, scripted: m?.scripted || o.scripted })
      return ''
    } finally {
      if (!side && !this.detachedTurns.has(signal) && !this.otherThreadMarker(t)) kvSet(ctx.db, inflight, '') // a detached turn leaves the newer run's marker alone
      // L3: the Bot and the thread that hosts its turn (a conversation driver) are idle once their last turn is over and no queued run or side turn holds them.
      for (const id of ids) {
        const n = (this.live.get(id) ?? 1) - 1
        if (n > 0) { this.live.set(id, n); continue }
        this.live.delete(id)
        if (!this.hasActiveRun(id) && !this.sides.has(id)) ctx.agents.setStatus(id, 'idle')
      }
    }
  }

  /** Long-gap resume, in the user message head so the cached system prompt stays put. */
  private resumeHead(sessionId: string): { type: 'text'; text: string }[] {
    const memo = loadMemo(this.ctx.db, sessionId)
    const block = memo && resumeBlock(memo, Date.now(), false)
    return block ? [{ type: 'text', text: block }] : []
  }

  private rememberThread(t: Target, user: string, assistant: string): void {
    const prev = loadMemo(this.ctx.db, t.mSessionId)
    const cp = loadCheckpoint(this.ctx.db, t.agent.id)
    const wrote = this.planned.delete(t.mSessionId)
    const todos = (wrote ? cp?.todos ?? [] : prev?.todos ?? []).map((x) => ({ id: x.id, content: x.content, status: x.status }))
    saveMemo(this.ctx.db, t.mSessionId, rollMemo(prev, user, assistant, todos, Date.now()))
  }

  /** Hide a streamed line the owner should not keep (narration, or a one-line plan announcement). */
  private blankText(t: Target, text: string): void {
    if (!text.trim()) return
    const e = [...this.ctx.tx.page(t.tAgentId, undefined, 40, t.tSessionId)].reverse().find((x) => x.body.kind === 'assistant_text' && x.body.text === text)
    if (e) this.ctx.tx.update(e.entryId, { text: '' })
  }

  /** `<reply_to>` head block: the quoted message (or card) the owner replied to. */
  private replyNote(id?: string): { type: 'text'; text: string }[] {
    const entry = id ? this.ctx.tx.get(id) : undefined
    if (entry && entry.seq <= this.ctx.tx.freshSeq(entry.agentId, entry.sessionId)) return [] // above a Start fresh divider: it must not come back as a quote
    const b = entry?.body
    const q = b?.kind === 'user_message' || b?.kind === 'assistant_text' ? b.text : b?.kind === 'widget' ? b.fallback : ''
    return q ? [{ type: 'text', text: `<reply_to id="${id}">${q.slice(0, 300)}</reply_to>` }] : []
  }

  /** Per-message "owner is viewing ..." notes from whichever plugin owns the item. */
  private viewingNote(agent: Agent, ref?: ViewingRef): string[] {
    if (!ref || agent.kind !== 'bot') return []
    for (const p of this.ctx.plugins.list()) {
      const n = p.viewing?.(this.ctx, agent, ref)
      if (n) return [n]
    }
    return []
  }

  /** The attachments hook of whichever plugin owns them; a failing hook leaves a note instead of failing the turn. */
  private async attachmentContent(agent: Agent, refs: AttachmentRef[] | undefined): Promise<{ native: Content; history: Content } | undefined> {
    const owner = refs?.length ? this.ctx.plugins.list().find((p) => p.attachments) : undefined
    if (!owner) return undefined
    try {
      return await owner.attachments!(this.ctx, refs!, { documents: capsOf(this.ctx.settings.modelFor(agent)).documents, computer: this.ctx.plugins.activeFor(agent).some((m) => m.id === 'computer') })
    } catch (e) {
      log.error('plugin', `[plugin ${owner.id}] attachments failed: ${errMsg(e)}`)
      const note: Content = [{ type: 'text', text: `(Attachments could not be read: ${refs!.map((r) => r.name).join(', ')})` }]
      return { native: note, history: note }
    }
  }

  /** P6: what a tool that was in flight when the server died actually produced, per its transcript card. */
  private recorded(toolUseId: string): { content: string; isError: boolean } | undefined {
    const e = this.ctx.tx.toolCall(toolUseId)
    const b = e?.body
    if (!e || b?.kind !== 'tool_call') return undefined
    if (b.status === 'done' || b.status === 'error' || b.status === 'denied') return { content: b.output ?? '', isError: b.status !== 'done' }
    this.ctx.tx.update(e.entryId, { status: 'cancelled', output: 'Interrupted by restart', endedAt: Date.now() })
    return undefined
  }

  /** Stop the run with a visible error (H2/H3). Quiet runs throw so their task fails with the message. */
  private halt(o: ConversationOpts, message: string, auditKind: string, data: Record<string, unknown>, finalText: string): string {
    const { t } = o
    this.ctx.audit.log(auditKind, t.agent.id, { ...data, source: o.source ?? 'user' })
    if (o.quiet) throw Object.assign(new Error(message), { code: auditKind })
    this.ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'error', message, code: auditKind }, t.author)
    if (!o.child) this.turnFailed(t, o.source ?? 'user', message, auditKind, o)
    return finalText
  }

  /** Plugin `turnFailed` hooks, after the error card is in the chat. */
  private turnFailed(t: Target, ran: Initiator, message: string, code: string | undefined, { messageId, plain, scripted }: Pick<ConversationOpts, 'messageId' | 'plain' | 'scripted'>): void {
    const source = ran === 'task' && plain && !messageId ? 'user' : ran // an owner message picked up again runs as a task turn (resumeSource), but it is still the owner's
    const own = t.tAgentId === t.agent.id && t.tSessionId === t.agent.currentSessionId && t.mSessionId === t.tSessionId
    let history = 0
    try { history = this.ctx.msgs.load(t.mSessionId).length } catch { /* a closing database */ }
    for (const p of this.ctx.plugins.list()) {
      try { p.turnFailed?.(this.ctx, { agentId: t.tAgentId, sessionId: t.tSessionId, own, ...(t.agent.id !== t.tAgentId ? { author: t.agent.id } : {}), source, message, ...(code ? { code } : {}), ...(messageId ? { messageId } : {}), ...(scripted ? { scripted: true as const } : {}), history }) } catch (e) { log.error('plugin', `[plugin ${p.id}] turnFailed failed: ${errMsg(e)}`) }
    }
  }

  /**
   * Runs again the turn of a Bot's own chat that ended on an error with its message still unanswered: the same chat is still open, its history ends with a user
   * message and is exactly as long as when it failed (`history`), so nothing has happened in it since. Only the model call is made again: finished tools are never
   * re-run, and every gate, approval and Stop check applies as on any turn. An owner turn runs as a task turn unless the owner asked (`by`): nobody is at the keyboard.
   * What the failed turn had read is still in front of the model, so the run starts with everything this chat has read from outside. `scripted`: as it was on the failed turn.
   * Returns the run's end, or undefined when nothing was started (busy, Stop all, answered, the chat moved on, or the server is stopping: a retry is not stored, so it could not wait for the next start).
   */
  retryUnanswered(o: { agentId: string; sessionId: string; source: Initiator; history: number; scripted?: boolean; by?: 'owner' }): Promise<void> | undefined {
    const { ctx } = this
    const { agentId, sessionId, source, by } = o
    const agent = ctx.agents.get(agentId)
    if (!agent || agent.kind !== 'bot' || agent.currentSessionId !== sessionId || ctx.settings.get().halted || ctx.boot.quiet || this.isBusy(agentId) || this.runs.has(sessionId)) return undefined
    const msgs = ctx.msgs.load(sessionId)
    if (msgs.length !== o.history || msgs[msgs.length - 1]?.role !== 'user') return undefined
    const run = new Run(agentId, sessionId)
    const inheritSources = [...this.chatLatch(sessionId)]
    run.resume = { source: resumeSource(source, by === 'owner'), ...(source === 'user' ? { plain: true } : {}), ...(o.scripted ? { scripted: true } : {}), ...(inheritSources.length ? { inheritSources } : {}) }
    this.runs.set(run.sid, run)
    ctx.audit.log('retry_unanswered', agentId, { source, by: by ?? 'auto' })
    return (run.done = this.drain(agentId, run))
  }

  /**
   * The manual tool loop over an existing session whose last message is a user message.
   * Returns the final assistant text. Throws on API errors (callers turn that into an error entry).
   */
  async runConversation(o: ConversationOpts): Promise<string> {
    const seen: Seen = {}
    const startedAt = Date.now()
    let finalText = ''
    let oc: ReturnType<Loop['outcomeOf']> | undefined
    try {
      finalText = stripNoReply(await this.converse(o, seen))
    } catch (e) {
      if (seen.end) seen.end.reason = o.signal.aborted ? 'aborted' : 'error'
      throw e
    } finally {
      // One terminal sweep, whatever path ended the turn: nothing this turn streamed stays open (a missing log line hid the last leak).
      for (const s of seen.streams ?? []) {
        try {
          const n = s.openCount()
          if (!n) continue
          log.error('loop', `[loop] ${n} streaming entr${n === 1 ? 'y' : 'ies'} still open at turn end (agent ${o.t.agent.id}); closing`)
          this.ctx.audit.log('invariant', o.t.agent.id, { what: 'open streaming entry at turn end', entries: n, source: o.source ?? 'user' })
          s.close()
        } catch (e) { log.error('loop', `[loop] close sweep failed: ${errMsg(e)}`) }
      }
      if (seen.end && o.outcome) o.outcome.reason = seen.end.reason
      oc = seen.end && seen.turn ? this.outcomeOf(o, seen.turn, seen.end, finalText) : undefined
      if (seen.end) this.ctx.trace.event({ type: 'turn_end', reason: seen.end.reason, rounds: seen.end.rounds, toolCalls: seen.end.guard.toolCalls, nudges: seen.end.guard.nudges, turnId: seen.end.guard.turnId, agentId: o.t.agent.id, child: !!o.child, ...(oc?.outcome ? { outcome: oc.outcome, outcomeReasons: oc.reasons } : {}) })
      if (seen.end) this.runEvent(o, o.child ? 'SubagentStop' : o.signal.aborted ? 'Interrupt' : 'Stop', seen.end.guard.turnId)
      if (oc?.outcome) this.outcomes.set(o.t.mSessionId, { outcome: oc.outcome, reasons: oc.reasons, tools: seen.end!.guard.calls.filter((c) => c.status === 'done').map((c) => c.name) }); else this.outcomes.delete(o.t.mSessionId)
      // One place for the chat latch: whatever a tainted turn read (declared sources, worker awaits, documents, past chats) taints the chat, not just the statically untrusted tools.
      if (seen.turn?.tainted && seen.turn.chat) for (const s of seen.turn.sources.size ? seen.turn.sources : ['outside']) seen.turn.chat.add(s)
      if (seen.turn?.chat?.size) kvSet(this.ctx.db, `chattaint:${o.t.mSessionId}`, JSON.stringify([...seen.turn.chat]))
      if (seen.turn?.tainted) this.turnSources.set(o.t.mSessionId, [...seen.turn.sources])
      else this.turnSources.delete(o.t.mSessionId)
    }
    // L5: after the reply, off the critical path: a slow hook (a model call) must not hold the Bot "thinking" or make the next message wait.
    if (seen.turn && !seen.turn.quiet && !o.child && !o.signal.aborted) void this.turnEnd(o, seen.turn, finalText, startedAt, oc)
    return finalText
  }

  /** Plugin `runEvent` hooks: fire-and-forget, so a slow or failing one never touches the run. */
  private runEvent(o: ConversationOpts, event: RunEvent['event'], turnId: string): void {
    const e: RunEvent = { event, agentId: o.t.agent.id, sessionId: o.t.mSessionId, turnId }
    for (const m of this.ctx.plugins.activeFor(o.t.agent)) {
      if (!m.runEvent) continue
      try { void Promise.resolve().then(() => m.runEvent!(this.ctx, e)).catch((err) => log.error('plugin', `[plugin ${m.id}] runEvent failed: ${errMsg(err)}`)) } catch (err) { log.error('plugin', `[plugin ${m.id}] runEvent failed: ${errMsg(err)}`) }
    }
  }

  /** The untrusted sources the last turn over model session `mSessionId` had read (empty = clean). A reply or hand-off made from that turn must carry them on. */
  takeSources(mSessionId: string): string[] {
    const s = this.turnSources.get(mSessionId) ?? []
    this.turnSources.delete(mSessionId)
    return s
  }

  /** Plugin `turnEnd` hooks, for the Bot that ran the turn. */
  /** How the turn ended (see outcome.ts); plugins add what only they know through `outcomeHints`. */
  private outcomeOf(o: ConversationOpts, turn: TurnState, end: NonNullable<Seen['end']>, finalText: string): { outcome: Outcome | undefined; reasons: string[] } {
    const hints = this.ctx.plugins.activeFor(o.t.agent).flatMap((m) => { try { const h = m.outcomeHints?.(this.ctx, o.t, turn); return h ? [h] : [] } catch (e) { log.error('plugin', `[plugin ${m.id}] outcomeHints failed: ${errMsg(e)}`); return [] } })
    return turnOutcome({ reason: end.reason, calls: end.guard.calls, finalText, hints })
  }

  private async turnEnd(o: ConversationOpts, turn: TurnState, finalText: string, startedAt: number, oc?: { outcome: Outcome | undefined; reasons: string[] }): Promise<void> {
    try {
      await Promise.allSettled(this.ctx.plugins.activeFor(o.t.agent).map(async (m) => {
        try { await m.turnEnd?.(this.ctx, o.t, turn, { finalText, startedAt, signal: o.signal, ...(oc?.outcome ? { outcome: oc.outcome, outcomeReasons: oc.reasons } : {}) }) } catch (e) { log.error('plugin', `[plugin ${m.id}] turnEnd failed: ${errMsg(e)}`) }
      }))
    } catch (e) { log.error('turnEnd', `[turnEnd] skipped: ${errMsg(e)}`) } // a closing database (shutdown) must not fail a finished turn
  }

  private async converse(o: ConversationOpts, seen: Seen): Promise<string> {
    const { ctx } = this
    o.t = { ...o.t, agent: agentForTurn(ctx, o.t.agent, o.t.tSessionId) } // per-chat overrides (plugin hook)
    o.t = { ...o.t, agent: unattendedAgent(ctx, o.t.agent, o.source ?? 'user') } // a plan Bot's background runs use the Background model
    // A Bot left in Plan mode: its routines and wakes are not a planning chat, so they get its normal tools (the owner's turns and workers stay read-only).
    if ((o.source ?? 'user') !== 'user' && !o.child && o.t.agent.planMode) o.t = { ...o.t, agent: { ...o.t.agent, planMode: undefined } }
    const { t, signal } = o
    const quiet = o.quiet ?? false
    const source = o.source ?? 'user'
    // L1: one tool snapshot for the whole turn (rebuilt next turn if the Bot's plugins changed).
    let snap = this.snapshotFor(t.agent, t.mSessionId, { child: o.child, only: o.tools, extra: o.extraTools, ...(o.hint !== undefined ? { hint: o.hint } : {}) })
    if (o.child) this.snapshots.delete(t.mSessionId) // one-shot sessions need no memory of their snapshot
    const system = o.system ?? await buildSystem(ctx, t.agent, snap, o.thread)
    const pro = !o.plain && !quiet && source !== 'user' && source !== 'agent' && source !== 'heartbeat' && !o.hold ? { source: source as ProactiveSource, why: o.why ?? (source === 'routine' ? 'A routine ran' : 'A background task finished') } : undefined
    const turn: TurnState = {
      quiet, source, startedAt: Date.now(), why: pro?.why ?? o.why, ...(o.chain ? { chain: o.chain } : {}),
      ...(o.task ? { task: o.task, taskAuthor: o.taskAuthor ?? 'bot' } : {}), ownerContext: !!o.ownerContext,
      tainted: !!o.untrusted || !!o.inheritSources?.length, sources: new Set([...(o.untrusted ? [source] : []), ...(o.inheritSources ?? [])]),
    }
    // Persisted per session (kv) so a restart does not clear it; a New chat has a new session id.
    const chat = this.chatLatch(t.mSessionId)
    turn.chat = chat
    for (const s of o.inheritSources ?? []) chat.add(s) // a hand-off from a tainted worker taints the chat like a read does
    turn.chatPrior = chat.size > 0
    seen.turn = turn
    if (o.continuePlan) {
      // A.2: carry on the earlier plan card instead of opening a second one.
      const cp = loadCheckpoint(ctx.db, t.agent.id)
      const card = cp?.sessionId === t.mSessionId && nextStep(cp.todos) ? [...ctx.tx.page(t.tAgentId, undefined, 200, t.tSessionId)].reverse().find((e) => e.body.kind === 'plan') : undefined
      if (card) turn.planEntryId = card.entryId
    }
    const answers = source === 'user' && !quiet && !o.child ? o.messageId : undefined
    turn.messageId = answers
    turn.read = o.read ?? (answers ? [answers] : [])
    const manifest: ManifestItem[] = [] // metadata about what went in; never prompt text
    let injP: Promise<void> | undefined
    if (!quiet && !o.child) {
      addItems(manifest, o.noteItems ?? [])
      injP = injectedItems(ctx, t.agent, snap, o.thread).then((items) => { addItems(manifest, items) })
    }
    // heartbeats (`hb:<agent>`) and non-isolated routine turns reuse their session: yesterday's expiry must not deny today's action. Once per run (converse is not re-entered).
    if (source === 'routine' || source === 'heartbeat') ctx.approvals.takeExpired(t.mSessionId)
    const guard = new Guard()
    const end = (seen.end = { guard, reason: 'text' as TurnEndReason, rounds: 0 })
    const loopCfg = ctx.settings.get().loop
    const maxRounds = o.child ? loopCfg.subagentMaxRounds : loopCfg.maxRounds
    const status = (s: AgentStatus) => {
      if (quiet) return
      ctx.agents.setStatus(t.agent.id, s)
      ctx.agents.setStatus(t.tAgentId, s)
    }
    let finalText = ''
    let superseded: string | undefined // a plan-nudged reply stays until a real follow-up replaces it, so a failed retry can't erase it
    const persistence = loopCfg.persistence
    const turnStart = Date.now()
    const acc = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0, usd: 0, tools: 0 }

    // One nudge = one user note after a reply that should not have ended the turn; counted and traced the same way for every kind.
    // `lead` blocks (tool results answering a cut-off call) ride in the same user message.
    const nudge = (kind: 'giveup' | 'recover' | 'promise' | 'plan' | 'verify' | 'cutoff' | 'empty', text: string | undefined, round: number, lead: Block[] = []) => {
      guard.nudges++
      settled = false // asked for more: silence is no longer right
      ctx.trace.event({ type: 'nudge', kind, round, turnId: guard.turnId, agentId: t.agent.id, child: !!o.child })
      this.put(signal, t.mSessionId, { role: 'user', content: [...lead, ...(text ? [{ type: 'text' as const, text }] : [])] as never })
    }
    // What the owner already saw of a reply that never finished joins the history, so the model's next turn knows it.
    // Only text (no half tool_use, no unsigned thinking), and only after a user message so roles keep alternating.
    const keepPartial = (streams: BlockStreams, why: string) => {
      const seenText = streams.seen()
      if (seenText && ctx.msgs.last(t.mSessionId)?.role === 'user') this.put(signal, t.mSessionId, { role: 'assistant', content: [{ type: 'text', text: seenText }, { type: 'text', text: why }] })
    }
    const replay = ctx.approvals.replayFor(t.mSessionId) // a call the owner approved after a restart: round 0 replays its assistant message
    let awaiting = false // the last tool round left a question card up for the owner
    let settled = false // the last tool round left nothing to say (`ToolDef.quietAfter`)
    let carry = '' // text of replies cut off and continued: the turn's final text is all of it
    let said = '' // the newest words the owner was shown: the final text of a turn that then ends without any

    for (let round = 0; round < maxRounds; round++) {
      end.rounds = round + 1
      guard.round = turn.round = round
      if (signal.aborted) { end.reason = 'aborted'; return finalText }
      ctx.trace.event({ type: 'step', round, turnId: guard.turnId, agentId: t.agent.id, child: !!o.child, sessionId: t.mSessionId })
      status('thinking')
      const settings = ctx.settings.get()
      const cx = ctx.settings.contextFor(t.agent)
      const lastRound = round === maxRounds - 1 // L6: no tools on the last allowed round, so the turn ends with a summary
      const takes = (text: string, by = snap.defs) => by.some((d) => yes(() => d.takesBack?.(text, { ctx, t, turn })))
      const streams = new BlockStreams(ctx, t, quiet, pro, o.hold, () => turn.replyTo ?? answers, takes)
      ;(seen.streams ??= []).push(streams)
      const replayed = round === 0 && !!replay
      let msg: BetaMessage
      let paid: TurnRequest['paid']
      let answeredBy: string | undefined
      const stepCut = new AbortController() // send-now aborts just this request (see abortSteer); the turn goes on
      this.stepCuts.set(t.mSessionId, stepCut)
      if (this.cutPending.delete(t.mSessionId)) stepCut.abort()
      try {
        let overflow: unknown // the context-length error, set for the one retry after it
        const call = () => {
          const history = stubSuperseded(pruneImages(withNative(ctx.msgs.load(t.mSessionId), o.native), 2, (n) => !!snap.defs.find((d) => d.name === n)?.keepImages), (n, i) => snap.defs.find((d) => d.name === n)?.observation?.(i)) // stale views of the same page/file; every backend gets this request
          const model = o.model ?? ctx.settings.modelFor(t.agent, t.mSessionId)
          let messages = foldMessages(ctx, t.agent, t.mSessionId, lastRound ? withFinalNote(history) : history)
          // Providers without native context editing get request-time clearing; Anthropic only on an overflow retry (and re-applying earlier clears), so its requests stay byte-identical otherwise.
          const native = capsOf(model)
          const g = guardContext(messages, { sessionId: t.mSessionId, mode: overflow !== undefined ? 'overflow' : native.contextEditing ? 'off' : 'pressure', window: contextWindow(model), trigger: cx.clearTrigger, keep: cx.clearKeep, atLeast: cx.clearAtLeast, overhead: Math.ceil((JSON.stringify(system).length + JSON.stringify(snap.params).length) / 4), persist: { load: () => { try { const v: unknown = JSON.parse(kvGet(ctx.db, `ctxcleared:${t.mSessionId}`) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } }, save: (ids) => kvSet(ctx.db, `ctxcleared:${t.mSessionId}`, JSON.stringify(ids)) } })
          messages = g.messages
          if (overflow !== undefined && !g.cleared) {
            // Nothing left to clear: drop the oldest whole turns from this request (the stored history stays), or fail as before if there is only one.
            const w = contextWindow(model), trimmed = trimOldTurns(messages, Math.floor(w * 0.7) - Math.ceil((JSON.stringify(system).length + JSON.stringify(snap.params).length) / 4))
            if (!trimmed) throw overflow
            messages = trimmed
          }
          if (g.reason) ctx.trace.event({ type: 'context_clear', reason: g.reason, estTokens: g.est, cleared: g.cleared, keptTools: g.kept, turnId: guard.turnId, agentId: t.agent.id, child: !!o.child })
          if (native.cacheBreakpoints) messages = stampHistoryCache(messages)
          const request: TurnRequest = {
              model, system, messages, tools: snap.params,
              effort: o.effort ?? t.agent.effort ?? settings.effort, signal: AbortSignal.any([signal, stepCut.signal]), agentId: t.agent.id, sessionId: t.mSessionId, source,
              thinkingDisplay: settings.loop.thinkingDisplay, contextEditing: settings.loop.contextEditing, compaction: compactionOf(ctx, t.agent, t.mSessionId, cx.compaction, messages), clear: { trigger: cx.clearTrigger, keep: cx.clearKeep, atLeast: cx.clearAtLeast },
              ...(lastRound ? { toolChoice: 'none' as const } : {}),
              ...(snap.defs.some((d) => d.streamInput) ? { streamTools: snap.defs.filter((d) => d.streamInput).map((d) => d.name) } : {}),
          }
          if (!quiet && !o.child) notifyRequest(ctx, { agentId: t.agent.id, sessionId: t.tSessionId, request })
          return ctx.claude.stream(request, streams).then((msg) => { paid = request.paid; answeredBy = request.answeredBy; return msg })
        }
        // Context too long: clear old tool results harder in the request view and retry once; a second failure ends with the usual error card.
        const attempt = () => replayed ? Promise.resolve({ id: 'replay', type: 'message', role: 'assistant', model: 'replay', content: replay!.content, stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } as unknown as BetaMessage) : call().catch((e) => {
          if (signal.aborted || overflow !== undefined || !isContextOverflow(e)) throw e
          overflow = e
          return call()
        })
        try {
          msg = await attempt()
        } catch (e) {
          // An oversized/unreadable image in the history would fail every later turn too: drop the images, tell the owner, retry once.
          // The turn's own request content (o.native, built from the message head) carries the same pictures and overrides the stored message, so strip it too.
          const nativeHadImage = !!o.native && JSON.stringify(o.native.content).includes('"image"')
          if (signal.aborted || !isImageError(e) || !(ctx.msgs.stripImages(t.mSessionId) || nativeHadImage)) throw e
          if (o.native) o.native = { ...o.native, content: stubImages(o.native.content) as Content }
          if (!quiet) emitNotice(ctx, t.tAgentId, t.tSessionId, msgOf('An image was too large and was removed from this conversation.'))
          msg = await attempt()
        }
      } catch (e) {
        streams.close(signal.aborted)
        if (signal.aborted) { keepPartial(streams, PARTIAL_INTERRUPTED); end.reason = 'aborted'; return carry + finalText }
        if (stepCut.signal.aborted) {
          // The owner's send-now cut this reply: what they saw stays, then the message they sent is read next (always an assistant turn between, so roles keep alternating).
          const seenText = streams.seen()
          this.put(signal, t.mSessionId, { role: 'assistant', content: [...(seenText ? [{ type: 'text' as const, text: seenText }] : []), { type: 'text' as const, text: STEP_CUT }] })
          this.put(signal, t.mSessionId, { role: 'user', content: (await o.steer?.('now')) ?? [{ type: 'text' as const, text: '(Continue.)' }] })
          settled = false
          continue
        }
        keepPartial(streams, PARTIAL_FAILED)
        // A dropped stream after the first token: continue once like a max_tokens cut-off instead of losing a long turn. Never with a tool_use in flight.
        if (!guard.resumed && !streams.tooled && !lastRound && isTransient(e)) {
          guard.resumed = true
          const seenText = streams.seen()
          carry += seenText
          if (seenText) nudge('cutoff', CONNECTION_NOTE, round)
          continue
        }
        throw e
      } finally {
        if (this.stepCuts.get(t.mSessionId) === stepCut) this.stepCuts.delete(t.mSessionId)
      }
      // Bookkeeping never sinks a finished reply: a failed SQLite write logs and the reply still closes below.
      if (injP) { await injP; injP = undefined; try { saveManifest(ctx, t.tSessionId, manifest) } catch (e) { log.error('loop', `[loop] manifest not saved: ${errMsg(e)}`) } }
      if (!o.child && !quiet) { const tk = tokensOf(msg); if (tk.input + tk.cacheRead + tk.cacheWrite) try { ctx.usage.setLast(t.mSessionId, answeredBy ?? o.model ?? ctx.settings.modelFor(t.agent, t.mSessionId), tk) } catch (e) { log.error('loop', `[loop] usage not saved: ${errMsg(e)}`) } }
      const used = tokensOf(msg)
      if (used.input + used.output + used.cacheRead + used.cacheWrite > 0) {
        const model = answeredBy ?? o.model ?? ctx.settings.modelFor(t.agent, t.mSessionId) // the fallback model when it answered: its price, its billing
        const billing = paid?.billing ?? (model.startsWith('local:') ? 'local' as const : 'api_key' as const)
        acc.input += used.input; acc.output += used.output; acc.cacheRead += used.cacheRead; acc.cacheWrite += used.cacheWrite
        const usd = billing === 'subscription' ? 0 : estimateUsd(model, used)
        acc.usd += usd
        acc.tools += msg.content.filter((b) => b.type === 'tool_use').length
        streams.turn = { model, inputTokens: acc.input, outputTokens: acc.output, cacheReadTokens: acc.cacheRead, cacheWriteTokens: acc.cacheWrite, usd: acc.usd, priced: billing === 'subscription' ? false : isPriced(model), billing, ...(paid?.reason ? { payReason: paid.reason } : {}), ms: Date.now() - turnStart, toolCalls: acc.tools, ...(manifest.length ? { manifest } : {}) }
      }
      if (signal.aborted) streams.close(true) // a provider that ends the stream quietly on Stop: the reply is still the owner-stopped one
      const uses = msg.content.filter((b): b is ToolUse => b.type === 'tool_use')
      const called = msg.stop_reason === 'max_tokens' ? [] : snap.defs.filter((d) => d.takesBack && uses.some((u) => u.name === d.name)) // a cut-off reply runs none of its calls
      if (!replayed) streams.finish(msg.content, (text) => takes(text, called))
      const shown = streams.seen()
      if (shown && !isNarration(shown)) said = carry + shown
      if (o.child) {
        const m = /^sub:([^:]+)/.exec(t.mSessionId)
        if (m) ctx.tasks.touchHandle(`sub:${m[1]}`)
      }
      finalText = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      if (round > 0 && uses.length && isNarration(finalText)) this.blankText(t, finalText)
      if (superseded && !uses.length && stripNoReply(finalText).trim()) { this.blankText(t, superseded); superseded = undefined }

      // Output limit: keep what was written and ask for the rest instead of ending. A cut-off tool_use has an incomplete input, so it is answered "not run", never executed.
      if (msg.stop_reason === 'max_tokens' && !lastRound && guard.cutoffs < MAX_CUTOFFS) {
        guard.cutoffs++
        carry += finalText
        this.put(signal, t.mSessionId, { role: 'assistant', content: msg.content })
        this.serverToolEntries(t, msg.content, snap, turn)
        if (uses.length) nudge('cutoff', undefined, round, uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, is_error: true, content: CUTOFF_TOOL })) as never)
        else nudge('cutoff', CUTOFF_NOTE, round)
        continue
      }
      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') {
        // A cut-off tool_use can't be answered, so only keep the turn when it has none.
        if (!uses.length) this.put(signal, t.mSessionId, { role: 'assistant', content: msg.content })
        const [message, code] =
          msg.stop_reason === 'refusal'
            ? ['The model declined to continue with this request', 'refusal']
            : ['The response was cut off because it reached the maximum length', 'max_tokens']
        end.reason = code as TurnEndReason
        if (quiet) throw new Error(message)
        ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'error', message, code }, t.author)
        if (!o.child) this.turnFailed(t, source, message, code, o)
        return carry + finalText
      }

      // L2: an owner/task turn that ends on nothing after tool calls; an owner turn with no tools too if the owner's message is in the chat (a hidden reaction turn may end empty), unless the model said NO_REPLY on purpose. NO_REPLY is silent only for proactive turns, which `pro` marks.
      const empty = !uses.length && (guard.toolCalls > 0 || (source === 'user' && !isNoReply(finalText) && !!answers && !!ctx.tx.get(answers))) && !pro && !o.hold && !quiet && !o.child && (source === 'user' || source === 'task') && !stripNoReply(finalText).trim() && !signal.aborted && msg.stop_reason !== 'pause_turn'
      if (!replayed) { // a replayed message is already in the history, and its cards are already shown
        this.put(signal, t.mSessionId, { role: 'assistant', content: empty ? [{ type: 'text', text: settled ? TURN_DONE : EMPTY_REPLY }] : msg.content }) // an empty assistant message is invalid history
        this.serverToolEntries(t, msg.content, snap, turn)
      }
      if (msg.stop_reason === 'pause_turn') continue
      if (empty) {
        if (settled) return said
        if (awaiting) return carry + finalText // the card is the reply; the answer arrives as the next message
        if (!guard.emptied) { guard.emptied = true; nudge('empty', EMPTY_NUDGE, round); continue }
        ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'notice', text: guard.toolCalls ? 'The Bot finished without a reply. What it did is in the cards above; ask it to summarize.' : 'The Bot finished without a reply. Try sending your message again.' }, t.author)
        return carry + finalText
      }
      if (!uses.length) {
        // The owner spoke while this reply was being written: it reads that message before any nudge (a nudge would send the model on with the old plan).
        const had = turn.read?.length ?? 0
        const late = signal.aborted ? undefined : await o.steer?.() // a stopped turn leaves a steered message queued (as below): it runs as the next turn
        if (late?.length) {
          // What came before is answered, unless this reply only announced work or left its plan open.
          if (!promisesAction(finalText, awaiting) && !(turn.planEntryId && openSteps(loadCheckpoint(ctx.db, t.agent.id), t.mSessionId).length)) turn.answered = had
          this.put(signal, t.mSessionId, { role: 'user', content: late })
          awaiting = settled = false // the owner spoke: a reply is owed again
          continue
        }
        // Gave up with routes untried: send it back, bounded by persistence.
        if (!quiet && (source === 'user' || source === 'task') && !lastRound && guard.denied === 0 && guard.giveUps < GIVEUP_CONTINUES[persistence] && givesUp(finalText)) {
          const untried = untriedRoutes([...snap.defs.map((d) => d.name), ...snap.unloaded], guard.used)
          if (untried.length) {
            guard.giveUps++
            nudge('giveup', giveUpNudge(untried), round)
            continue
          }
        }
        // Ended on a tool error with the task not done: one more try at the obvious fix, bounded, never twice for the same error.
        const lf = guard.lastFail
        if (lf && (source === 'user' || source === 'task') && !lastRound && guard.denied === 0 && !signal.aborted && guard.recovers < RECOVER_NUDGES[persistence]
          && (guard.failsBy.get(lf.name) ?? 0) < FAIL_LIMIT[persistence] && guard.toolFails < 2 * FAIL_LIMIT[persistence] && !guard.recovered.has(`${lf.name}:${lf.reason}`) && endsOnRecoverable(finalText)) {
          guard.recovers++
          guard.recovered.add(`${lf.name}:${lf.reason}`)
          nudge('recover', recoverNudge(lf.name, lf.reason), round)
          continue
        }
        // A reply that announces work and stops, or leaves this turn's own plan open, did not finish; ask once or twice, never past a denial.
        // Child runs are quiet: they have no card to blank, but the same bounded nudge applies.
        if ((source === 'user' || source === 'task') && !lastRound && guard.denied === 0 && !signal.aborted) {
          if (guard.promises < PROMISE_NUDGES[persistence] && !o.mentions?.length && promisesAction(finalText, awaiting)) {
            guard.promises++
            nudge('promise', PROMISE_NUDGE, round)
            continue
          }
          const open = !guard.planNudges && turn.planEntryId ? openSteps(loadCheckpoint(ctx.db, t.agent.id), t.mSessionId) : []
          if (open.length && !planBlocked(finalText)) {
            guard.planNudges++
            if (!quiet && !/[.!?]\s+\S/.test(finalText.trim())) superseded = finalText // a one-line announcement is redundant after the follow-up; anything longer stays
            nudge('plan', planNudge(open.map((s) => s.content)), round)
            continue
          }
          // Ending on an unchecked change: ask once to check it. A question to the owner is left alone.
          if (!guard.verifyNudged && checkable(guard.calls) && !/\?\s*$/.test(finalText.trim()) && this.outcomeOf(o, turn, end, finalText)?.outcome === 'unverified') {
            guard.verifyNudged = true
            nudge('verify', VERIFY_NUDGE, round)
            continue
          }
        }
        return carry + finalText
      }
      if (lastRound) {
        // The model ignored tool_choice none: answer its calls so the history stays valid, then give up.
        this.put(signal, t.mSessionId, { role: 'user', content: uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, is_error: true, content: 'Not run: out of tool rounds.' })) })
        break
      }
      guard.toolCalls += uses.length

      // A turn on a plugin's turnModel reached for a real tool: nothing runs on it, and its draft is wiped. The Bot's own model writes the one reply.
      // A tool that ends the turn (`endsTurn`, also one that decides once it has run) is not a handoff: the words already streamed are the reply.
      const handsOff = uses.some((u) => !snap.defs.find((d) => d.name === u.name)?.endsTurn)
      let by: string | undefined
      if (!o.child && !quiet && (by = ctx.settings.dropTurnModel(t.agent.id, t.mSessionId)) && handsOff) {
        this.blankText(t, finalText)
        const note = 'Not run: handed to the Bot\'s full model.'
        for (const u of uses) { const e = openCall(ctx, t, { toolUseId: u.id, name: u.name, input: u.input }); closeCall(ctx, e, t.agent.id, { tool: u.name, input: u.input, source, status: 'cancelled', output: note }) }
        this.put(signal, t.mSessionId, { role: 'user', content: uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, is_error: true, content: note })) })
        ctx.audit.log(`${by}.escalated`, t.agent.id, { tools: uses.map((u) => u.name) })
        continue
      }

      // The owner spoke while the model was deciding: its calls have not run, so they are not run blindly; it answers the owner first.
      const early = signal.aborted ? undefined : await o.steer?.('now') // only send-now: a plain message waits for this round's tool results
      if (early !== undefined) {
        awaiting = settled = false // the owner spoke: a reply is owed again
        const skipped = uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, is_error: true, content: 'Not run: the owner sent a new message first.' }))
        for (const u of uses) { const e = openCall(ctx, t, { toolUseId: u.id, name: u.name, input: u.input }); closeCall(ctx, e, t.agent.id, { tool: u.name, input: u.input, source, status: 'cancelled', output: 'Not run: the owner sent a new message first.' }) }
        this.put(signal, t.mSessionId, { role: 'user', content: [...skipped, ...early] })
        continue
      }

      // H2: corrective ladder per call (note, then not run, then halt); streaks count rounds, not calls inside one parallel round.
      const sigOf = (u: ToolUse) => `${u.name}:${canon(u.input)}`
      const polls = uses.map((u) => isPoll(snap.defs.find((d) => d.name === u.name), u.input, ctx, t))
      const stuck = guard.stuck.plan(uses.map((u, i) => ({ name: u.name, sig: sigOf(u), poll: polls[i]! })), maxRounds)
      const stuckEvent = (kind: StuckKind, action: 'note' | 'block' | 'halt', tool: string) => ctx.trace.event({ type: 'stuck', kind, action, tool, turnId: guard.turnId })
      if (stuck.halt) {
        const results = uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, is_error: true, content: 'Stopped: repeated action' }))
        this.put(signal, t.mSessionId, { role: 'user', content: results })
        end.reason = 'loop_detected'
        stuckEvent(stuck.halt.kind, 'halt', stuck.halt.tool)
        const hu = uses.find((u) => u.name === stuck.halt!.tool) ?? uses[0]!
        return this.halt(o, stuck.halt.kind === 'per_tool_cap' ? `Stopped: the Bot called ${hu.name} too many times in one run. Say "continue" and I'll pick up from here.` : 'Stopped: the Bot repeated the same action', 'loop_detected', { tool: hu.name, input: hu.input }, finalText)
      }

      // P5: calls in one round run concurrently, so a round that reads untrusted content taints the outbound calls beside it too.
      // A local web tool is outbound only when something else tainted the turn: it must not gate itself for reading.
      const prior = turn.tainted
      // A tool that calls other tools (callsTools) may read untrusted data while its siblings run, so it counts like an untrusted sibling.
      const risky = (x: ToolUse) => snap.untrusted.has(x.name) || !!snap.defs.find((d) => d.name === x.name)?.callsTools
      const soft = new Map(uses.map((u) => [u, prior || uses.some((x) => x !== u && risky(x))]))
      const atCall = { tainted: turn.tainted, sources: [...turn.sources], chat: [...(turn.chat ?? [])] } // what the model had read when it wrote this batch
      for (const u of uses) this.taint(snap, turn, u.name)
      if (uses.length > 1) for (const u of uses) if (risky(u) && !snap.untrusted.has(u.name)) { turn.tainted = true; turn.sources.add(snap.owner.get(u.name) ?? u.name) }
      turn.batch = [...uses, ...msg.content.filter((b): b is Extract<Block, { type: 'server_tool_use' }> => b.type === 'server_tool_use' && !b.name.startsWith('tool_search'))].map(({ id, name }) => ({ id, name, def: snap.defs.find((d) => d.name === name) }))
      const results = await Promise.all(uses.map((u, i) => (replayed && !replay!.ids.has(u.id) ? this.settledCall(u) : stuck.calls[i]!.block ? this.blockedCall(o, t, u, source) : this.runTool(o, snap, turn, u, status, guard, soft.get(u)!, false, atCall))))
      uses.forEach((u, i) => {
        const p = stuck.calls[i]!
        if (p.block) return stuckEvent('repeat', 'block', u.name)
        const same = !polls[i] && guard.stuck.settle(sigOf(u), textOf(results[i]!.content))
        const kind = p.note ?? (p.repeatCheck && same ? 'repeat' : undefined)
        if (kind) { results[i] = withNote(results[i]!, NOTES[kind]); stuckEvent(kind, 'note', u.name) }
      })
      const notes = !o.child && !quiet ? await this.stepBoundary(t, round, signal, turn.startedAt ?? Date.now()) : [] // plugins may hold here or add notes; the tool round is already over
      const steers = signal.aborted ? [] : (await o.steer?.()) ?? [] // a stopped turn leaves a steered message queued: it runs as the next turn instead of vanishing into this one
      this.put(signal, t.mSessionId, { role: 'user', content: [...results, ...steers, ...notes] }) // the owner's steers and plugin notes ride in after the tool results
      const ranOk = uses.flatMap((u, i) => { const def = snap.defs.find((d) => d.name === u.name); return def && !results[i]!.is_error ? [{ def, out: textOf(results[i]!.content) }] : [] })
      awaiting = !steers.length && ranOk.some((x) => x.def.awaitsOwner?.(x.out))
      const anyFailed = results.some((r) => r.is_error) // of `ranOk` none did, so for each of them this is another call
      settled = !steers.length && !anyFailed && ranOk.some((x) => yes(() => x.def.quietAfter?.(x.out)))
      ctx.msgs.pruneToolImages(t.mSessionId, 2, (n) => !!snap.defs.find((d) => d.name === n)?.keepImages)
      if (!quiet && !o.child) {
        uses.forEach((u, i) => { if (!results[i]?.is_error) addItems(manifest, openedItems(ctx, t.agent, snap, u.name, (u.input ?? {}) as Record<string, unknown>, textOf(results[i]?.content)))  })
        saveManifest(ctx, t.tSessionId, manifest)
      }
      // A tool that ends the turn (pass): keep the history alternating and stop without another model round.
      // (a steer taken at this boundary is unanswered: another model round reads it first)
      const enders = steers.length ? [] : ranOk.filter((x) => endsNow(x.def, x.out, anyFailed) && (x.def.endsTurn === true || !promisesAction(finalText))) // "I'll fix it now" beside a call that decides per output: the work comes first
      if (enders.length) {
        end.reason = 'ends_turn'
        this.put(signal, t.mSessionId, { role: 'assistant', content: [{ type: 'text', text: TURN_DONE }] as never })
        return enders.some((x) => x.def.endsTurn === true) ? '' : said // a pass has no reply; the rest may end behind words that are one
      }
      if (uses.some((u) => u.name === LOAD_TOOLS_NAME || (snap.local && u.name === LOCAL_SEARCH_NAME))) snap = this.snapshotFor(t.agent, t.mSessionId, { child: o.child, only: o.tools, extra: o.extraTools }) // loaded namespaces join the list after the cache breakpoint

      // An unanswered card is not a denial, so a run cannot be stopped by them as such; but each one waits out its whole expiry, so cap them.
      // ponytail: a flat count; per-rule dedupe already covers routines and heartbeats (approvals `expired`), this bounds task and agent runs.
      if (source !== 'user' && guard.expiredCards >= MAX_EXPIRED_CARDS && !signal.aborted) {
        end.reason = 'denials_stop'
        return this.halt(o, `This ${source === 'routine' ? 'routine' : 'background run'} stopped because ${guard.expiredCards} approval cards went unanswered, so the rest didn't run. Approve it next time or tell the Bot how to proceed.`, 'denials_stop', { expired: guard.expiredCards }, finalText)
      }
      // H3: 3 consecutive / 10 total denials (unattended runs: 3 in total, E23) stop the run.
      if ((guard.consecutiveDenied >= 3 || guard.denied >= (source === 'user' ? 10 : 3)) && !signal.aborted && !steers.length) {
        end.reason = 'denials_stop'
        return this.halt(o, source === 'user' ? 'Stopped after repeated denials — tell the Bot how you\'d like to proceed.' : `This ${source === 'routine' ? 'routine' : 'background run'} stopped because an approval card was denied or unanswered, so the rest didn't run. Approve it next time or tell the Bot how to proceed.`, 'denials_stop', { denied: guard.denied }, finalText)
      }
    }
    // Out of rounds is a plain end, not a failure: the owner can say "continue", and a worker hands its parent what it has.
    end.reason = 'round_limit'
    if (quiet || o.child) return (o.child ? `[partial: stopped at ${maxRounds} rounds] ` : '') + (finalText || `Stopped at the limit of ${maxRounds} tool rounds before finishing; what was done so far is in the tool results above.`)
    ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'notice', text: `Stopped after ${maxRounds} tool rounds. Say "continue" and I'll pick up from here.` }, t.author)
    return finalText
  }

  /** Plugins' `stepBoundary` hooks, one after another: each may wait (Stop ends the wait) and add notes for the model. */
  private async stepBoundary(t: Target, round: number, signal: AbortSignal, since: number): Promise<{ type: 'text'; text: string }[]> {
    const out: { type: 'text'; text: string }[] = []
    for (const m of this.ctx.plugins.list()) {
      if (!m.stepBoundary) continue
      try {
        const r = await m.stepBoundary(this.ctx, t, { round, signal, since })
        for (const text of r?.notes ?? []) out.push({ type: 'text', text })
      } catch (e) { log.error('plugin', `[plugin ${m.id}] stepBoundary failed: ${errMsg(e)}`) }
    }
    return out
  }

  /** Run `fn` after earlier holders of `key` finish (one at a time per key); no key = no lock. The key is dropped once its chain drains. */
  private async locked<T>(key: string | undefined, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!key) return fn()
    const prev = this.locks.get(key) ?? Promise.resolve()
    let release!: () => void
    const tail = prev.then(() => new Promise<void>((r) => (release = r)))
    this.locks.set(key, tail)
    const done = () => { release(); if (this.locks.get(key) === tail) this.locks.delete(key) }
    try { await (signal ? raceRun(prev, signal, Infinity) : prev) } catch (e) { void prev.then(done); throw e } // Stop while queued: leave the line, the lock passes on
    try { return await fn() } finally { done() }
  }

  /** P5: reading a tool whose results are untrusted taints the rest of the turn. */
  private taint(snap: Snapshot, turn: TurnState, tool: string): void {
    if (!snap.untrusted.has(tool)) return
    turn.tainted = true
    turn.sources.add(snap.owner.get(tool) ?? tool)
    turn.chat?.add(snap.owner.get(tool) ?? tool)
  }

  /** An identical-call repeat that is not run: the card and the history still get an answer, and the model carries on. */
  private blockedCall(o: ConversationOpts, t: Target, u: ToolUse, source: Initiator): ToolResult {
    const e = openCall(this.ctx, t, { toolUseId: u.id, name: u.name, input: u.input })
    closeCall(this.ctx, e, t.agent.id, { tool: u.name, input: u.input, source, status: 'error', output: BLOCKED })
    return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: BLOCKED }
  }

  /** A call of a replayed message that was not the approved one: what it recorded before the restart, else "interrupted" (what msgs.repair says). */
  private settledCall(u: ToolUse): ToolResult {
    const k = this.recorded(u.id)
    return { type: 'tool_result', tool_use_id: u.id, content: k ? k.content || '(empty)' : 'Interrupted by restart', ...(k && !k.isError ? {} : { is_error: true }) }
  }

  /** How each call ended, for a tool that called it (`ToolCtx.callTool`): the model-facing result only says error or not. */
  private ended = new WeakMap<ToolResult, ToolStatus>()

  private async runTool(o: ConversationOpts, snap: Snapshot, turn: TurnState, u: ToolUse, status: (s: AgentStatus) => void, guard: Guard, softTaint = false, bridged = false, atCall?: ToolCtx['atCall']): Promise<ToolResult> {
    const started = Date.now()
    const { ctx } = this
    const { t, signal } = o
    const srcBefore = turn.sources.size
    guard.used.add(u.name)
    const source = o.source ?? 'user'
    const def = snap.defs.find((d) => d.name === u.name)
    let input = (u.input && typeof u.input === 'object' ? u.input : {}) as Record<string, unknown>
    // `_`-prefixed fields are the server's own (prepare sets them): a model-supplied one never reaches a tool that prepares, so it cannot mask or forge a verdict.
    if (def?.prepare) input = Object.fromEntries(Object.entries(input).filter(([k]) => !k.startsWith('_') || k === INVALID_ARGS))
    const rawOutbound = isOutbound(def, snap.outbound.has(u.name), input, softTaint || !!turn.chatPrior, { ctx, t, turn })
    // A connected app's outbound tool defaults to Ask; a call its `outboundIf` clears (no attendees) is just a write. The owner's own override still wins.
    const policyFor = (ob: boolean) => def?.outboundIf && !ob && !ctx.settings.get().toolPolicy[u.name] ? 'allow' : ctx.plugins.policy(snap.owner.get(u.name), u.name)
    // Raw input only seeds the running card and may only make a call stricter: after `prepare` all three are recomputed and can never be looser.
    let outbound = rawOutbound
    let policy = policyFor(outbound)
    const rawSurface = surfaceOf(def, outbound, policy, input)
    let surface = rawSurface
    const entryId = openCall(ctx, o.child && t.sideSessionId && !t.via ? { ...t, tSessionId: t.sideSessionId } : t, { toolUseId: u.id, name: u.name, surface, input })
    let closed = false
    let began = false // def.run was entered: tells an interrupted call that may have partly run from one that never started
    let full: Snapshot | undefined
    let used: string[] = []
    const scrub = (s: string) => {
      if (used.length && ctx.vault) s = ctx.vault.scrub(s, used)
      return scrubByPlugins(ctx, t.agent, u.name, s) // fails closed: a scrub that throws withholds the result
    }
    let authorizedBy: AuthorizedBy | undefined
    const images: { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'; data: string } }[] = []
    let thumb: Thumb | undefined
    let editNote: string | undefined
    let edited: string[] = []
    const finish = (s: ToolStatus, output: string, isError: boolean, forModel?: string): ToolResult => {
      closed = true
      guard.lastFail = undefined
      // P5 plumbing: keep what untrusted calls returned (or calls that tainted the turn) so taint gates can spot it echoed in outbound values.
      if (snap.untrusted.has(u.name) || turn.sources.size > srcBefore) turn.seen = ((turn.seen ?? '') + '\n' + output).slice(-200_000)
      if (editNote) { output = `${editNote}\n${output}`; if (forModel) forModel = `${editNote}\n${forModel}` } // tell the model what the owner changed
      if (s === 'denied') {
        guard.denied++
        guard.consecutiveDenied++
      } else if (s !== 'cancelled') guard.consecutiveDenied = 0
      guard.calls.push({ name: u.name, input, output: output.slice(0, 4000), ...(typeof input.command === 'string' ? { exit: exitOf(output) } : {}), isError, status: s, wrote: s === 'done' && wroteBy(u.name, surface, input, def?.readOnly), ...(output === EXPIRED_REASON ? { expired: true } : {}) }) // ponytail: output cut at 4 kB, so a verifier that greps past it misses
      if (s === 'done') {
        if (u.name === 'todo_write') this.planned.add(t.mSessionId)
      }
      closeCall(ctx, entryId, t.agent.id, { tool: u.name, input, auditRedact: def?.auditRedact, surface, authorizedBy, status: s, output, source, thumb, eventLine: def?.eventLine })
      ctx.trace.event({ type: 'tool', turnId: guard.turnId, name: u.name, status: s, agentId: t.agent.id, child: !!o.child, durationMs: Date.now() - started, ...(s === 'error' ? { error: redactSecrets(scrub(output.split('\n')[0] ?? '')).slice(0, 200) } : {}) }) // reason only (never input), so failures can be diagnosed from the trace
      if (turn.tainted) ctx.tx.update(entryId, { tainted: true }) // lets past-conversation summaries skip this session
      const text = forModel ?? (output || '(empty)')
      // Images go to the model only on a direct call: a bridged call (code mode) hands its result to a program, which gets the text.
      const res: ToolResult = { type: 'tool_result', tool_use_id: u.id, content: images.length && !isError && !bridged ? [{ type: 'text', text }, ...images] : text, ...(isError ? { is_error: true } : {}) }
      this.ended.set(res, s)
      return res
    }
    // Hard gate (also for bridged and subagent calls, which share this path): a Bot in plan mode may only call read-only tools.
    // Owner turns and workers only: a Bot left in Plan mode must not silently refuse its own routines' writes.
    if (!def?.readOnly) {
      if ((source === 'user' || o.child) && (ctx.agents.get(t.agent.id) ?? t.agent).planMode) return finish('error', PLAN_REFUSAL, true)
    }
    if (policy === 'block' && def) return finish('error', `${u.name} is blocked by the owner's settings.`, true)
    if (!def && snap.unloaded.has(u.name)) return finish('error', `${u.name} is not loaded yet. Call tool_search {query} to load it, then call it again.`, true)
    if (!def && o.child && ctx.plugins.activeFor(t.agent).some((m) => m.childExcluded && Array.isArray(m.tools) && m.tools.some((d) => d.name === u.name))) return finish('error', `${u.name} is not available to background workers. Finish what you can and report that the parent Bot should run ${u.name} itself; this is not a permission denial.`, true)
    // A tool of an enabled app that needs reconnecting is missing from the list; say that, not "not enabled".
    if (!def) {
      const down = ctx.plugins.idsFor(t.agent).flatMap((id) => { const m = ctx.plugins.get(id); return m && Array.isArray(m.tools) && m.tools.some((d) => d.name === u.name) ? [{ m, st: ctx.plugins.status(m) }] : [] }).find((x) => x.st.state !== 'ready')
      if (down?.st.state === 'needs_connection') {
        const shown = ctx.plugins.showConnect(t, down.m, { source }) // a plugin that offers a Connect card says what it showed; none (or a routine or heartbeat) falls back to the link
        return finish('error', `${u.name} is unavailable right now: ${shown ? `${down.m.name} needs connecting. It is still enabled for you, so do not say it was disabled. ${shown.replace(/[.\s]+$/, '')}` : ctx.plugins.connectNote(down.m, down.st.hint)}. This is not a permission denial.`, true)
      }
      if (down) return finish('error', `${u.name} is unavailable right now: ${down.m.name} has an error (${down.st.state === 'error' ? down.st.error : 'needs review'}). It is still enabled for you, so do not say it was disabled; tell the owner this. This is not a permission denial.`, true)
    }
    if (!def) {
      const hidden = ctx.plugins.activeFor(t.agent).flatMap((m) => (Array.isArray(m.tools) ? m.tools : [])).find((d) => d.name === u.name && d.when?.(ctx, t.agent, t.mSessionId) === false)
      if (hidden) return finish('error', `${u.name} is off for you right now: ${hidden.whenNot ?? 'a setting or a missing key turns it off'}. It is not a permission denial; tell the owner if it is needed.`, true)
    }
    if (!def) return finish('error', `Unknown tool "${u.name}". It is not enabled for you; use one of your listed tools, or ask the owner to enable it.`, true)
    // A plugin may refuse a call (a paused mission): the reason goes back to the model as a tool error.
    for (const m of ctx.plugins.list()) {
      let why: string | undefined
      try { why = m.denyTool?.(ctx, t, def) } catch (e) { log.error('plugin', `[plugin ${m.id}] denyTool failed: ${errMsg(e)}`); why = 'A safety check failed, so this was not run. Tell the owner.' } // a gate that cannot answer refuses: it exists to stop calls (a paused mission)
      if (why) return finish('error', why, true)
    }

    if ((isMacHostTool(def, snap.owner.get(u.name)) || def.ownerMac) && ctx.approvals.boxOnly(t.mSessionId)) return finish('error', "The owner asked for your own computer this turn, so host_* tools are off. Use box_shell, box_read_file, box_write_file or box_list_directory instead.", true)

    // Before prepare and the gate: a malformed call never reaches either, so nothing can run on an input the model did not mean.
    if (INVALID_ARGS in input) { ctx.trace.event({ type: 'invalid_input', tool: u.name, turnId: guard.turnId }); return finish('error', 'Your arguments were not valid JSON (cut off or malformed); resend the call.', true) }
    // Not blocking: tools tolerate aliases and coercions (memory_recall's legacy `regex`). A mismatch only becomes a hint on the error the tool then raises.
    const invalid = validateInput(def, input)
    if (invalid) ctx.trace.event({ type: 'invalid_input', tool: u.name, turnId: guard.turnId })

    const destructiveOf = (inp: Record<string, unknown>) => !!def.destructive?.(inp) || (!!def.askFirstDestructive && ctx.settings.askFirstFor(ctx.agents.get(t.agent.id) ?? t.agent) && def.askFirstDestructive(inp))
    const dangerOf = (inp: Record<string, unknown>, ob: boolean) => dangerHit(u.name, inp, ctx.settings.get().assistant.danger, { outbound: ob, irreversible: !!def.irreversible?.(inp), cwd: typeof inp.cwd === 'string' ? inp.cwd : undefined })
    const kFloorOf = (inp: Record<string, unknown>) => skipFloor(u.name, inp, { send: snap.outbound.has(u.name) && (def.outboundIf?.(inp) ?? true) })
    const pFloor = pluginFloor(ctx, snap.owner.get(u.name), u.name)
    try {
      authorizedBy = 'standing'
      if (def.prepare) {
        input = await def.prepare(input, { ctx, t, turn, signal })
        ctx.tx.update(entryId, { input: redactValue(input) }) // the card shows what will really happen
        outbound = rawOutbound || isOutbound(def, snap.outbound.has(u.name), input, softTaint || !!turn.chatPrior, { ctx, t, turn })
        policy = outbound === rawOutbound ? policy : policyFor(outbound)
        // Monotone: a surface the raw call already had is never swapped for another (a looser always-allow one, or a Mac one); prepare may only add a surface.
        surface = rawSurface ?? surfaceOf(def, outbound, policy, input)
        if (surface !== rawSurface) ctx.tx.update(entryId, { surface })
        if (policy === 'block') return finish('error', `${u.name} is blocked by the owner's settings.`, true)
      }
      const destructive = destructiveOf(input)
      const hard = irreversible(def, input, { outbound, destructive })
      const planned = planOpen(ctx.db, t.agent.id, t.mSessionId)
      const side = u.name !== 'todo_write' && !!(def.write || outbound || surface || hard)
      const ek = effectKey(u.name, input)
      const cp0 = loadCheckpoint(ctx.db, t.agent.id)
      // Only irreversible calls are deduped: a reversible shell/write call (a test run) must re-run and return fresh output.
      if (hard && cp0?.sessionId === t.mSessionId) {
        const prev = cp0.effects.find((e) => e.key === ek)
        if (prev) return finish('done', `Already done in this plan; not run again.\n${prev.result}`, false)
      }
      this.touchInflight(t)
      // Judged on the final input, before the gate test: a tool that prepares may not skip the card for lacking a surface when its prepared input carries a danger signal.
      const hit = dangerOf(input, outbound)
      // A Skip floor (send, payment, force-push, vault) is judged here so the plan, decide and Skip paths all agree on it.
      // Kernel floor first; the owner plugin's risk.floors only adds one when the kernel has none (gate gets both, so the layers agree).
      const kFloor = kFloorOf(input)
      const floor = kFloor ?? pFloor
      const newSignal = !!def.prepare && (destructive || !!hit || !!floor) // a tool that prepares is gated on what it prepared, whatever the raw input said
      const gateSurface = surface ?? ((newSignal || (planned && hard)) ? 'writes' as const : undefined)
      if (gateSurface) {
        // P5: after untrusted content, outbound tools ask the owner whatever the mode or auto-review says.
        // A tool that gates once content was read must not gate itself for being the thing that read it: only earlier (or sibling) reads count.
        // Mac only: the owner's Mac must not be driven by an earlier turn's injected content. Asks when the chat read a source the owner has not seen since they allowed Mac use (a source = the reading plugin's id).
        const carry = !!def.gateWhenTainted && onMacSurface(ctx, snap.owner.get(u.name), gateSurface) && source === 'user' && !o.child && [...(turn.chat ?? [])].some((s) => !ctx.approvals.macSeen(t.mSessionId).has(s))
        const tainted = (outbound && (turn.tainted || (!!def.outboundWhenTainted && !!turn.chatPrior))) || (!!def.gateWhenTainted && (softTaint || carry || (!!def.gateWhenChatTainted && !!turn.chatPrior)))
        const mode = ctx.settings.modeFor(ctx.agents.get(t.agent.id) ?? t.agent, gateSurface)
        // Mac host calls: the daemon's own Local tools setting. 'never' fails here; 'ask' takes a human tap or the Bot's Skip permissions ('skip' frame), never a bare 'standing'.
        const macHost = onMacSurface(ctx, snap.owner.get(u.name), gateSurface)
        const macMachine = macHost ? ctx.bridge.connectedMachine(typeof input.deviceId === 'string' ? input.deviceId : undefined) : undefined
        const macLevel = macMachine && ctx.bridge.appliedLevel(macMachine) // what the owner chose for that computer (or its own setting), under its own ceiling
        const hostName = macMachine?.label || 'this computer' // cards and errors name the machine the call runs on, whatever its OS
        if (macLevel === 'never') return finish('error', macNever(hostName), true)
        const skipOn = skipOf(ctx, t, source)
        const macAsk = macHost && macLevel === 'ask' && source === 'user' && !o.child && !skipOn // no Skip: the plan/decide shortcuts would send 'standing', so they raise the card instead
        // The owner's "Never allow" rules hold for every gated call, however it would have run (the Bot decides, a plan, a standing grant, always-allow). A hit asks, like the danger list. Only Skip permissions passes them by.
        const never = ctx.settings.get().autoReview.blockInstructions
        const ruled = never.length > 0 && !skipOn && mode !== 'blocked' && await breaksOwnerRule(ctx, { toolName: u.name, surface: gateSurface, input: def.autoSeesInput ? input : auditView(def.auditRedact, input) as Record<string, unknown>, agentId: t.agent.id, rules: never, unattended: source !== 'user' })
        const caught = !!hit || ruled
        // A tainted turn asks (prompt injection) unless the Bot's Skip is on: Skip waives taint, only the floors (send, payment, force-push, vault, takeover) still ask. A screen click is not classified; it follows the surface mode.
        const gd = gateDecision({ decide: ctx.settings.decideFor(ctx.agents.get(t.agent.id) ?? t.agent), hit: caught, outbound, tainted: !!tainted, destructive, hard, planned, blocked: mode === 'blocked', policy, floor: !!floor })
        // Auto mode: a call that would run unasked is still classified (E2); unsure or no key -> the card.
        const autoVet = gd.kind === 'decide' && (source === 'user' || !skipOn) && mode !== 'blocked' && ctx.settings.autoFor(ctx.agents.get(t.agent.id) ?? t.agent) && autoVets(def, snap.owner.get(u.name), input, !!def.write || !!surface)
        // An open plan runs reversible steps on its own. Send, spend, delete and other irreversible steps still stop for one approval.
        if (gd.kind === 'plan' && !macAsk) {
          ctx.audit.log('approval_skipped', t.agent.id, { tool: u.name, reason: 'plan' })
        } else if (sandboxAutoAllow(u.name, snap.owner.get(u.name), { outbound, destructive, policy, blocked: mode === 'blocked', hit: caught, hard })) {
          ctx.audit.log('approval_skipped', t.agent.id, { tool: u.name, reason: 'sandbox' }) // no-network sandbox, writes only to versioned files
        } else if (gd.kind === 'decide' && !autoVet && !macAsk) {
          ctx.audit.log('approval_skipped', t.agent.id, { tool: u.name, reason: 'decide' })
        } else {
          const askAnyway = ruled || tainted || policy === 'ask' || destructive // the owner's Ask overrides always-allow and auto-review
          const force = gd.force || ruled // sends always ask; a danger-list hit asks even when the Bot decides the rest
          if (destructive) ctx.audit.log('destructive_forced_approval', t.agent.id, { tool: u.name })
          // Why it was forced: this turn's own reads, the chat's earlier reads (turn.sources is then empty), or a gateWhenTainted soft taint.
          if (tainted && !skipOn) ctx.audit.log('taint_forced_approval', t.agent.id, { tool: u.name, sources: [...turn.sources], reason: outbound && turn.tainted ? 'turn' : (outbound && turn.chatPrior) || (carry && !softTaint) ? 'chat' : 'soft', chatSources: [...(turn.chat ?? [])] })
          // A tool may waive the prompt (the owner's allow-list), but only on an attended owner turn: never past Ask, a blocked surface,
          // a tainted turn, a routine/heartbeat/background run, a subagent, or a tool that resolves vault secrets.
          const redacted = auditView(def.auditRedact, input)
          // One Mac approval per chat: later calls on a host_* surface run unasked unless something forces the owner (destructive, danger list, taint, Ask).
          const macChat = onMacSurface(ctx, snap.owner.get(u.name), gateSurface) && source === 'user' && !o.child && mode !== 'blocked' && !caught && !floor
          // A standing grant ("Always allow <tool> for this Bot") waives the card on an attended owner turn only, never past taint, a floor, destructive, danger-list, Ask or blocked. Secret use has its own strict vault_use gate, so shell tools stay grantable.
          const grantable = !tainted && !destructive && !caught && !floor && policy !== 'ask' && mode !== 'blocked' // E12: a floor (send, payment, force-push) is never grantable
          const standing = grantable && source === 'user' && !o.scripted && !!ctx.agents.get(t.agent.id)?.allowTools?.includes(u.name) // E12: attended owner turns only; grantable excludes taint and floors
          // An owner-minted waiver (the tool's own task grant) holds in a worker too: the owner clicked that run's own card. Same limits as a standing grant, plus no forced ask.
          const taskOk = taskGrantLimits({ tainted: !!tainted, hit: caught, floor: !!floor, policy, blocked: mode === 'blocked', vault: !!def.vault, source })
          const taskGranted = taskOk && !destructive && !gd.force && !autoVet && !!def.taskGrant?.(input)
          // A plugin's per-call waiver (a step's Auto-accept edits): the same limits as an owner-minted task grant, and no forced ask.
          const stepWaived = taskOk && !destructive && !gd.force && ctx.plugins.list().some((m) => { try { return !!m.waiveCard?.(ctx, t, def, input) } catch { return false } })
          const skip = standing || taskGranted || stepWaived || !autoVet && (!askAnyway && source === 'user' && !o.scripted && !o.child && !def.vault && mode !== 'blocked' && !!def.skipApproval?.(input, { ctx, t, tainted, turn })
            || (macChat && !gd.force && !askAnyway && ctx.approvals.macAllowed(t.mSessionId)))
          if (skip) ctx.audit.log('approval_skipped', t.agent.id, { tool: u.name, input: redactValue(redacted), ...(standing ? { reason: 'standing' } : taskGranted ? { reason: 'task-grant' } : stepWaived ? { reason: 'step-mode' } : {}) })
          // Auto may vet a forced card when nobody is present only if nothing the owner set or the kernel floors forced it: not a danger-list hit, an Ask the owner chose, a floor, a destructive or irreversible call.
          const ownerRule = caught || (policy === 'ask' && !!ctx.settings.get().toolPolicy[u.name])
          const autoForced = !ownerRule && !floor && !destructive && !hard && mode !== 'blocked'
          const ask = async (over: Partial<Parameters<typeof ctx.approvals.gate>[0]> = {}) => ctx.approvals.gate({
            t, surface: gateSurface, toolName: u.name, toolUseId: u.id, toolEntryId: entryId, input, auditInput: redacted, auditRedact: def.auditRedact, autoSeesInput: def.autoSeesInput,
            ...(macChat && !gd.force && !ctx.approvals.macAllowed(t.mSessionId) ? { title: `Use ${hostName} in this chat?` } : {}), summary: def.summary(input, { ctx, agent: t.agent }), detail: def.detail?.(input, { ctx, agent: t.agent }) ?? JSON.stringify(input, null, 2), presentation: await buildPresentation(ctx, def, input, { agent: t.agent, tainted: !!tainted, outbound, title: SURFACE_TITLES[gateSurface], taskGrantable: taskOk }), signal, source, force, ownerRule, autoForced, task: turn.task, taskAuthor: turn.taskAuthor, ownerContext: turn.ownerContext, turnTainted: !!(turn.tainted || turn.chatPrior), ...(autoVet ? { autoOnly: true } : {}),
            skip: skipOf(ctx, t, source), floor: kFloor, pluginFloor: pFloor, // secret use has its own strict vault gate (def.vault only means the tool accepts placeholders)
            review: def.review && (() => def.review!(ctx, t, input)),
            recheck: recheckFor(ctx, t, turn, def, signal), remember: def.rememberLabel?.(input), coalesce: def.coalesceKey?.(input), tabKey: def.tabKey?.(input),
            grant: grantable && !def.rememberLabel?.(input), chatRule: grantable && !gd.force, ruleChecked: ruled ? 'hit' : 'clear', run: guard.turnId, ...over,
          })
          if (!skip) {
            const g = await ask()
            // 'cancelled' leaves guard.denied alone, so two instant retries can't halt the run before it reports.
            if (!g.ok && g.repeat) return finish('cancelled', g.reason, true, JSON.stringify({ denied: true, reason: 'already asked in this run and nobody answered, so it did not run and no new card was shown. Do not retry it; finish your other steps. The owner can see it was skipped.' }))
            // Auto was unsure and nobody is there: this one step is skipped, the turn goes on (not a denial toward the stop).
            if (!g.ok && g.autoUnsure) return finish('cancelled', g.reason, true)
            // E23: nobody is there to answer an unattended run's card; the model gets a denial it can read and the run goes on (the third one halts it).
            // An unanswered card is not the owner saying no: it does not count toward the stop. The model is still told it did not run.
            if (!g.ok && source !== 'user' && !signal.aborted && !g.steered && g.reason === EXPIRED_REASON) {
              guard.expiredCards++
              return finish('cancelled', g.reason, true, JSON.stringify({ denied: false, expired: true, reason: 'nobody answered the approval card in time, so this did not run. Do not retry it or work around it; carry on with your other steps and say in your report that it was skipped.' }))
            }
            if (!g.ok && source !== 'user' && !signal.aborted && !g.steered) return finish('denied', g.reason, true, JSON.stringify({ denied: true, reason: 'nobody can approve this; do not retry or work around it' }))
            if (!g.ok) return finish(signal.aborted || g.steered || g.reason === EXPIRED_REASON ? 'cancelled' : 'denied', g.reason, true) // a steered card is the owner changing course and an expired one was never answered: neither is a denial toward the stop
            authorizedBy = g.authorizedBy
            if ((macChat && !gd.force || carry) && g.authorizedBy === 'approval') ctx.approvals.allowMac(t.mSessionId, turn.chat) // approving the Mac card is the chat grant; it also records which outside sources the owner has now seen
            if (g.authorizedBy === 'approval') try { def.approved?.(g.input ?? input, { ctx, t, turn, always: !!g.always, ownerAlways: !!g.ownerAlways }) } catch { /* remembering never fails the call */ }
            if (g.authorizedBy === 'approval' && g.ownerAlways && def.alwaysSite) try { const site = def.alwaysSite(g.input ?? input, { ctx, t }); if (site) addTrustedSite(rawCtx(ctx), site) } catch { /* remembering never fails the call */ }
            if (g.input) { edited = describeEdits(input, g.input).keys; input = g.input; editNote = g.note; ctx.tx.update(entryId, { input: redactValue(input) }) } // the owner edited: run what they approved
          }
          // E9: the daemon's own gate is on 'ask' and only takes a human approval, so a grant's 'standing' would be refused. Raise the per-chat Mac card once instead.
          if (authorizedBy !== 'approval' && macAsk) { // standing, auto-review, auto-mode: none are a human tap
            if (ctx.approvals.macAllowed(t.mSessionId)) authorizedBy = 'approval'
            else {
              const g = await ask({ title: `Use ${hostName} in this chat?`, skip: false, force: true, chatRule: false, grant: false, remember: undefined })
              if (!g.ok) return finish(signal.aborted || g.steered ? 'cancelled' : 'denied', g.reason, true)
              authorizedBy = g.authorizedBy
              if (g.authorizedBy === 'approval') ctx.approvals.allowMac(t.mSessionId, turn.chat)
            }
          }
        }
        // Skip permissions waived the card (no floor hit): say so on the frame instead of passing it off as an approval.
        if (authorizedBy === 'standing' && macHost && skipOn) authorizedBy = 'skip'
      }
      if (signal.aborted) return finish('cancelled', 'Cancelled', true, INTERRUPTED_NOT_RUN)
      // Secrets: the original (placeholder) input is what the transcript, audit and approvals saw; only `def.run` gets the real one.
      const sealed = def.vault && ctx.vault ? await ctx.vault.resolve({ t, def, turn, input, toolUseId: u.id, toolEntryId: entryId, signal, source, isChild: !!o.child }) : undefined
      used = sealed?.used ?? []
      if (signal.aborted) return finish('cancelled', 'Cancelled', true, INTERRUPTED_NOT_RUN)
      status('working')
      let lastTail = 0
      const auth = authorizedBy
      // ponytail: lock key guessed from input field names; give tools an explicit `lockKey(input)` if a plugin needs finer keys.
      const res = ['path', 'file', 'id', 'documentId', 'canvasId', 'routineId', 'to'].map((k) => input[k]).find((v) => v !== undefined && v !== null)
      const lock = (def.write || surface) && !def.callsTools ? `${t.agent.id}:${snap.owner.get(u.name)}:${res === undefined ? '*' : String(res)}` : undefined
      const call = () => {
        if (signal.aborted) throw new Error('Cancelled') // a call queued behind a lock must not start after Stop
        began = true
        const sac = new AbortController()
        const cac = new AbortController() // aborts this call alone at the deadline; the lock is released then (ponytail: a tool that ignores the signal can still finish, the timeout text warns the model)
        const sset = this.steerAcs.get(t.mSessionId) ?? this.steerAcs.set(t.mSessionId, new Set()).get(t.mSessionId)!
        sset.add(sac)
        const tracked = !o.quiet && !o.child // a child's or a quiet turn's wait is not what the owner sees the Bot doing
        if (tracked) this.flight(t, u.id, watchLine(def, input, ctx, t), 1)
        if (this.steerPending.has(t.mSessionId)) sac.abort() // the owner already spoke: a wait that honors steers returns now
        // T2: the turn does not wait on a tool that ignores the abort signal, and no call holds it past the deadline.
        return raceRun(def.run(sealed?.input ?? input, {
        ctx: ownerCtx(ctx, snap.owner.get(u.name)), t, signal: AbortSignal.any([signal, cac.signal]), steerSignal: sac.signal, authorizedBy: auth, trusted: edited.length ? { edited } : undefined, toolUseId: u.id, toolEntryId: entryId, isChild: !!o.child, grant: o.tools, source: o.scripted && source === 'user' ? 'agent' : source, turn, routine: o.routine, vaultAllows: used.length ? sealed?.allows : undefined,
        readBefore: softTaint,
        ...(atCall ? { atCall } : {}),
        widget: widgetPoster(ctx, snap.owner.get(u.name), t, turn, u.id),
        turnId: guard.turnId,
        attach(imgs, th) {
          for (const i of imgs) images.push({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.dataBase64 } })
          if (th) thumb = th
        },
        // A tool that calls other tools (callsTools): same pipeline per call, against a snapshot with nothing deferred. Results are not spilled.
        callTool: async (name, input, opts) => {
          full ??= buildSnapshot(ctx, t.agent, { child: o.child, only: o.tools, provider: providerOf(ctx.settings.modelFor(t.agent, t.mSessionId)), model: ctx.settings.modelFor(t.agent, t.mSessionId), session: t.mSessionId, all: true })
          const r = await this.runTool(opts?.signal ? { ...o, signal: AbortSignal.any([signal, opts.signal]) } : o, full, turn, { type: 'tool_use', id: uid(), name, input } as ToolUse, status, guard, turn.tainted, true)
          return { text: typeof r.content === 'string' ? r.content : JSON.stringify(r.content), isError: !!r.is_error, status: this.ended.get(r) }
        },
        tail(s) {
          if (closed || Date.now() - lastTail < 200) return
          lastTail = Date.now()
          ctx.tx.update(entryId, { outputTail: redactWindow(scrub(s)) })
        },
        }), signal, def.noDeadline ? Infinity : this.toolDeadlineMs, () => cac.abort(), () => ctx.approvals.waiting(t.mSessionId)).finally(() => { sset.delete(sac); if (!sset.size) this.steerAcs.delete(t.mSessionId); if (tracked) this.flight(t, u.id, undefined, -1) })
      }
      let out: string
      try {
        out = scrub(await this.locked(lock, call, signal))
      } catch (e) {
        if (def.idempotent && !signal.aborted && transientErr(e) && !TIMEOUT.test(errMsg(e))) { // a socket reset is not the tool's answer: one more run, then the error stands
          await new Promise((r) => setTimeout(r, 250))
          if (signal.aborted) throw e
          out = scrub(await this.locked(lock, call, signal))
        } else {
        // L12: one retry, never of an irreversible call (the approval covered one run) or after a timeout (the first may still be running).
        if (signal.aborted || !(planned || turn.planEntryId || planOpen(ctx.db, t.agent.id, t.mSessionId, true)) || hard || TIMEOUT.test(errMsg(e))) throw e
        if (!transientErr(e)) {
          const why = scrub(errMsg(e))
          const blocked = this.failStep(t, turn, why)
          throw new Error(`${why}\nThis is a tool error, not a permission denial. Steps that depend on this one were marked failed: ${blocked || 'none'}. If the error does not affect them (e.g. an optional check failed), find another route or skip this step, re-plan with todo_write, and continue the owner's request.`)
        }
        await new Promise((r) => setTimeout(r, PLAN_RETRY_MS))
        if (signal.aborted) throw e
        try {
          out = scrub(await this.locked(lock, call, signal))
        } catch (e2) {
          const why = scrub(errMsg(e2)) // the stored plan note and the thrown text both reach the model
          const blocked = this.failStep(t, turn, why)
          throw new Error(`${why}\nRetried once. This is a tool error, not a permission denial. Steps that depend on this one were marked failed: ${blocked || 'none'}. If the error does not affect them (e.g. an optional check failed), find another route or skip this step, re-plan with todo_write, and continue the owner's request.`)
        }
        }
      }
      this.taint(snap, turn, u.name)
      taintFromResult(snap, turn, u.name, out)
      const cutForCode = bridged && out.length > MAX_OUTPUT
      if (cutForCode && def.noCut) throw new Error(`${u.name} failed because the text is too long: one call returns at most ${MAX_OUTPUT} characters. ${def.noCut}`)
      if (side) this.noteEffect(t, turn, u.name, input, out, hard && !HOLD_TEXT.test(out)) // reversible calls only refresh the step result; refusals are never memoised
      // A reversible call nobody approved gets an Undo on its card; the model is told so it can say it.
      const undoNote = authorizedBy !== 'approval' ? recordUndo(ctx, entryId, t.agent.id, snap.owner.get(u.name), def, { input, output: out, t }) : ''
      // L3: long results are stored server-side; the model gets head + tail and reads the rest with output_read.
      const spill = ctx.settings.contextFor(t.agent).spillChars
      if (!bridged && u.name !== 'output_read' && out.length > spill) {
        const { id } = ctx.outputs.put(t.agent.id, out, snap.owner.get(u.name), turn.tainted ? [...turn.sources] : undefined) // a spill from a tainted turn taints whoever reads it back
        return finish('done', out, false, spillView(out, id, spill) + undoNote)
      }
      const kept = cutForCode ? `${CUT_RESULT}\n${cap(out)}` : cap(out)
      return finish('done', kept, false, undoNote ? kept + undoNote : undefined)
    } catch (e) {
      if (signal.aborted) return finish('cancelled', 'Cancelled', true, began ? INTERRUPTED_RAN : INTERRUPTED_NOT_RUN)
      const err = scrub(errMsg(e))
      const note = errorNudge(u.name, err.split('\n')[0], guard.failsBy.get(u.name) ?? 0, ctx.settings.get().loop.persistence, untriedRoutes([...snap.defs.map((d) => d.name), ...snap.unloaded], guard.used), guard.toolFails)
      guard.failsBy.set(u.name, (guard.failsBy.get(u.name) ?? 0) + 1)
      guard.toolFails++
      guard.nudges++
      ctx.trace.event({ type: 'nudge', kind: 'error', round: guard.round, turnId: guard.turnId, agentId: t.agent.id, child: !!o.child })
      // The nudge is for the model only: on the stored entry it made every failure multi-line, so the owner's footer fell back to the generic reason.
      const res = finish('error', err, true, `${err}${invalid ? `\n${invalid}` : ''}\n${note}`)
      guard.lastFail = { name: u.name, reason: err.split('\n')[0]! }
      return res
    }
  }

  /** Refresh the in-flight step id so a crash mid-step still knows where the plan was. */
  private touchInflight(t: Target): void {
    const raw = t.mSessionId.includes('~p') ? undefined : kvGet(this.ctx.db, `inflight:${t.tAgentId}`)
    if (!raw) return
    try {
      const cur = JSON.parse(raw) as { session: string; source: Initiator }
      const step = nextStep(loadCheckpoint(this.ctx.db, t.agent.id)?.todos ?? [])
      kvSet(this.ctx.db, `inflight:${t.tAgentId}`, JSON.stringify({ ...cur, ...(step ? { step: step.id } : {}) }))
    } catch { /* a bad inflight row is replaced on the next turn */ }
  }

  /** Update the in-progress step result; when `keep`, also remember the (irreversible) effect on the open plan so a resume does not run it again. */
  private noteEffect(t: Target, turn: TurnState, name: string, input: Record<string, unknown>, output: string, keep: boolean): void {
    const cp = loadCheckpoint(this.ctx.db, t.agent.id)
    if (!cp || cp.sessionId !== t.mSessionId) return
    const step = cp.todos.find((s) => s.status === 'in_progress')
    const next = rememberEffect(cp, effectKey(name, input), output, step?.id, keep)
    saveCheckpoint(this.ctx.db, t.agent.id, next)
    if (turn.planEntryId) this.ctx.tx.update(turn.planEntryId, { todos: toPlanItems(next.todos) })
    this.touchInflight(t)
  }

  /** Cancel the current step and every step that waits on it. Returns the downstream step names. */
  private failStep(t: Target, turn: TurnState, reason: string): string {
    const cp = loadCheckpoint(this.ctx.db, t.agent.id)
    if (!cp || cp.sessionId !== t.mSessionId) return ''
    const cur = cp.todos.find((s) => s.status === 'in_progress') ?? nextStep(cp.todos)
    if (!cur) return ''
    const todos = failDownstream(cp.todos, cur.id, reason)
    saveCheckpoint(this.ctx.db, t.agent.id, { ...cp, todos })
    if (turn.planEntryId) this.ctx.tx.update(turn.planEntryId, { todos: toPlanItems(todos) })
    return todos.filter((s) => s.status === 'failed' && s.id !== cur.id).map((s) => s.content).join('; ')
  }

  /** Web search/fetch run on Anthropic's side; surface them as tool_call cards (tool search is internal and stays out of the chat). */
  private serverToolEntries(t: Target, content: Block[], snap: Snapshot, turn: TurnState): void {
    for (const b of content) {
      if (b.type !== 'server_tool_use' || b.name.startsWith('tool_search')) continue
      this.taint(snap, turn, b.name)
      const res = content.find((r) => 'tool_use_id' in r && r.tool_use_id === b.id) as { content?: unknown } | undefined
      const rc = res?.content as { type?: string; error_code?: string; url?: string } | { title?: string; url?: string }[] | undefined
      const failed = !Array.isArray(rc) && !!rc?.type?.endsWith('_error')
      const output = Array.isArray(rc)
        ? rc.map((r) => `${r.title ?? ''} ${r.url ?? ''}`.trim()).join('\n') || 'No results'
        : failed ? `Error: ${rc?.error_code}` : rc?.url ?? ''
      const now = Date.now()
      this.ctx.tx.add(
        t.tAgentId, t.sideSessionId && !t.via ? t.sideSessionId : t.tSessionId,
        { kind: 'tool_call', toolUseId: b.id, name: b.name, input: redactValue(b.input), status: failed ? 'error' : 'done', output: cap(output, ENTRY_OUTPUT_MAX), startedAt: now, endedAt: now },
        t.author,
      )
    }
  }
}

/** Latest user text, for intent routing. Not part of the cached prefix. */
function userHint(ctx: Ctx, session: string): string {
  const msgs = ctx.msgs.load(session)
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!
    if (m.role !== 'user') continue
    const c = m.content
    if (typeof c === 'string') return c
    if (Array.isArray(c)) return c.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n')
  }
  return ''
}

const FINAL_NOTE =
  '<system-note>This is your last allowed step and tools are turned off. Reply with a short summary of what you did, what you found, and what is still left, so the owner can pick it up from here.</system-note>'

/** Plugin message views, oldest registration first. A thrown hook leaves the list it was given. */
function foldMessages(ctx: Ctx, agent: Agent, sessionId: string, messages: Msg[]): Msg[] {
  let out = messages
  for (const p of ctx.plugins.activeFor(agent)) {
    try {
      const v = p.viewMessages?.(ctx, agent, sessionId, out)
      if (v) out = v
    } catch (e) { log.error('plugin', `[plugin ${p.id}] viewMessages failed: ${errMsg(e)}`) }
  }
  return out
}

/** First plugin that returns a boolean decides. Otherwise the Context compaction setting. */
function compactionOf(ctx: Ctx, agent: Agent, sessionId: string, setting: boolean, messages: Msg[]): boolean {
  for (const p of ctx.plugins.activeFor(agent)) {
    try {
      const n = p.serverCompaction?.(ctx, agent, sessionId, { setting, messages })
      if (typeof n === 'boolean') return n
    } catch (e) { log.error('plugin', `[plugin ${p.id}] serverCompaction failed: ${errMsg(e)}`) }
  }
  return setting
}

/** L6: the request-only note on the last round (not stored in the session history). */
function withFinalNote(msgs: Msg[]): Msg[] {
  const last = msgs.at(-1)
  if (!last || last.role !== 'user') return msgs
  const content = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content
  return [...msgs.slice(0, -1), { role: 'user', content: [...content, { type: 'text', text: FINAL_NOTE }] }]
}

/** Swap the stored user message for the one this turn sends (e.g. with a native PDF block); the store keeps the text-only one. */
const withNative = (h: Msg[], n: ConversationOpts['native']): Msg[] => (n && h[n.at]?.role === 'user' ? h.map((m, i) => (i === n.at ? { ...m, content: n.content } : m)) : h)
