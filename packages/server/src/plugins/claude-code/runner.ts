import { knownEngine, SETTINGS_PATHS, SPAWN_UNKNOWN, type CodeTask } from '@tabs/protocol'
import { deprioritize } from '@tabs/protocol/priority'
import { redactSecrets } from '../../redact.js'
import { postInstead } from '../../errors.js'
import { log } from '../../log.js';
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { commitsSince, commitsSinceAsync, killPid, pidAlive } from '../../jobs.js'
import { ntfyNotifier } from '../notify/push.js'
import os from 'node:os'
import path from 'node:path'
import { query as sdkQuery, type ModelUsage, type Options, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { CODE_ENGINE_LABELS, engineLabel, scrubSecrets, stepPhrase, type CodeAttachmentRef, type CodeCcOptions, type CodeWithdrawn, type CodeConfig, type CodeEngineId, type CodeNeedsConfirm, type CodeResult, type CodeShip, type Initiator, type CodeMode } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { readPlain } from '../../regularfile.js'
import { HttpError, errMsg, tailOf, uid } from '../../util.js'
import { resolveClaudeCli } from './cli.js'
import { adoptRemote, remoteSpawner } from './remotespawn.js'
import { missingOn, remoteBinOf, remoteBinPath } from './remoteengine.js'
import type { RemoteProcess } from '../../bridge-spawn.js'
import { isServerMachine, machineLabel, remoteExec, resolveMachine, setLastMachine, shq } from './machines.js'
import { redetect, repoMachine, vcsOf } from './repos.js'
import { blockOf, contentOf, type Block as MsgBlock, type Extra } from './attachmap.js'
import { load as loadAttachment } from './attach.js'
import { claimGoal, commandRefusal, goalDelivered, goalLine, markGoal, pinnedGoal, syncGoal } from './goal.js'
import { engineFor, pickEngine, registeredEngine } from './engines.js'
import { claudeConfigRoot, getProfile, profileEnv } from './profiles.js'
import { fakeQuery } from './fakeprovider.js'
import { blockingSetup, runAutomatic, setupPlan } from './projectactions.js'
import { copiedLine, copyIncluded } from './wtinclude.js'
import { readRootProjectFile } from './rootfile.js'
import { portEnv } from './portblock.js'
import { fastOpt } from './fastcheckout.js'
import { layoutRefusal, makeLayoutWorktree } from './wtlayout.js'
import { readEnv, repoExecPairs, repoExecPairsSync, REF_OK, addWorktree, git, removeWorktree, resolveBase, worktreeParent, worktrees } from './git.js'
import { readProjectFile } from './projectfile.js'
import { createTaskFolder, removeTaskRepos, type MadeTask } from './taskfolder.js'
import { beginSetup, cancelled, nestedRefusal, prepareWorktree, queueSetupActions, type Setup } from './wtsetup.js'
import { ensureFolder } from './wtsafe.js'
import { wakeBots } from './botwake.js'
import { HELPER_RESTARTED, isMachineOfflineText } from '../../bridge.js'
import { clearNotice, endProblem, outageOver, sayLog, setNotice } from './notice.js'
import { capMessage, gather, measuredLine, plainSummary, prLine } from './facts.js'
import { measurePlain, snapStart } from './snapshot.js'
import { outputTail } from './outputtail.js'
import { save } from './save.js'
import { saveWith } from './savehooks.js'
import { followWorktree } from './followwt.js'
import { contractFor, resolveShip } from './ship.js'
import { place } from './place.js'
import { mem } from './memory.js'
import { claudeExtraArgs, launchOf, RefsNeeded, warmLaunch, type Launch } from './enginelaunch.js'
import { canUseToolFor } from './perms.js'
import { bypassHooks } from './bypassfloor.js'
import { remoteServers } from './remotebrowser.js'
import { closeBrowserMcp, ensureBrowserMcp, sdkEnv as bmEnv, sdkServers, writeMcpConfig, writeSdkMcpConfig } from './browsermcp.js'
import { capEventInput, planOpen, trackSub } from './plan.js'
import { PLAIN_NOTE, SCRATCH_BRANCH, SCRATCH_REPO, SCRATCH_WHY, type CodeWaiting } from '@tabs/protocol'
import { denyPendingHalted, restoreWaiting } from './prompts.js'
import { dropHookSecret, newHookSecret } from './policy.js'
import { PIN_LOST, forgetConversation, keptHistory, resumeAtOptions } from './rewind.js'
import { snapshotContext } from './handoff.js'
import { placeholderTitle, nameSession } from './autotitle.js'
import { branchPlan } from './branchname.js'
import { resumeProblem, clashOf, ownerActive, ownerTyping, reserve } from './control.js'
import { phaseOf } from './phase.js'
import { addEvent, codeBus, config, env as clock, staleMs, events, originOf, reactivate, refuseArchived, repoLabel, repoOf, sessions, syncCard, useGlobalSetup, type HeldMsg, type Rec } from './store.js'
import { judge, env as watchEnv } from './watch.js'
import { CARD_HINT, CLI_MODE, claudeArgs, continuesFolder } from './interactive.js'
import { hookTools, missingToolNote } from './hooktools.js'
import { childEnv, codeEventText, spawnPtyAny, termAppend, termRegister, termSource, type PtyProc } from './term.js'
import { CtxWeakMap } from '../../rawctx.js'
import { assertRoom, makeScratch, removeScratchDir } from './scratch.js'
import { canCheckpoint, endTurn, openTurn, takeUndoNote, undoGuard } from './checkpoint.js'
import { CONTINUE_AFTER_CRASH, CONTINUE_AFTER_PAUSE, MAX_RESTARTS, STDERR_KEEP, allowRestart, errorExcerpt, forgetRestarts } from './recover.js'
import { MAX_RETRIES, backoffMs, isTransient, isUsageLimit, resetAt } from './retry.js'
import { beforeExpiryMs, compactBeforeExpiry } from './idlecompact.js'
import { forgetProvider, resumeGone } from './resumefresh.js'
import { movable, moveAside } from './steermove.js'
import { cacheTtlOf } from './cachettl.js'
import { intoHeld, mirrorCli, pullFromCli, type CliEntry } from './queuepause.js'
import { clearLimited, limitKey, markLimited, refusedDelay, startModel } from './limitpolicy.js'
import { answered, giveBack, handed, keepStarting, lostWords, recoverStarting, resent, startingOf } from './unsent.js'
import { awaited, cutNote, noteCut, restartRow, workRow } from './cutoff.js'
import { mayAuto } from '../recovery/mode.js'
import { LIFTED, dueLimits, keepLimit, limitStep, limitWhen } from './limitwait.js'
import { capsFromInit, discoverLive, mergeCaps } from './caps.js'
import { cachedPct, ctxOf, partsOf, usageTokens, windowFor } from './ctxcalc.js'
import { applyProjectMcp, effective, engineProblem, skillDenyRules } from './projectdefaults.js'
import { agentOff, codeMcpRefsCold, forSession, warmCodeMcpRefs } from '../code-mcp/model.js'
import { ccArgs, ccForcesSdk, ccSettings, EXTRA_ARGS_OK, mcpServersOf, sdkCcOptions, settingsGrantBypass } from './ccopts.js'
import { routeSlash, knownCommands, isCodexCompact } from './slashroute.js'
import { cancelElicits, elicitFor } from './elicit.js'
import { noteUse, onResult, takeContext } from './mcpapps.js'
import { otherMessage, runningTasks, settleTasks, taskOf, type Loose } from './sdkmsgs.js'
import { refreshStatusLine } from './setup.js'
import { BYPASS, auditMode, bypassProblem } from './bypass.js'
import { keepImages } from './toolimages.js'
import { claudeCodingModel } from './claudemodel.js'
import { sessionDefault } from './defaultmodel.js'
import { lowerSession } from './agentprio.js'

/** Test seam: the SDK (a stub under TABS_FAKE_PROVIDER, like the model providers). */
// Test runs (node --test) and the fake provider never open a real `claude` TUI; a test that wants the pty stubs spawnPty.
/** The last message kept per session, for code_status (the UI gets 2 KB of it). */
const LAST = 16_384
const noPty = process.env.NODE_TEST_CONTEXT !== undefined || process.env.TABS_FAKE_PROVIDER === '1'
/** `report` measures the task off the event path (git, gh), stores the result and phase, then delivers the notice. */
export const env = { spawnPty: (noPty ? () => null : spawnPtyAny) as (cmd: string, args: string[], cwd: string) => PtyProc | null, query: (process.env.TABS_FAKE_PROVIDER === '1' ? fakeQuery : sdkQuery) as typeof sdkQuery, report: (ctx: Ctx, s: Rec, what: string): void => void conclude(ctx, s, what), resolveCli: (override?: string): string | undefined => (process.env.TABS_FAKE_PROVIDER === '1' ? undefined : resolveClaudeCli(override)),
  /** Is this pid a `claude` process (guards pid reuse after a restart)? */
  isClaude: (pid: number): boolean => { try { return /claude/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 })) } catch { return false } },
  kill: (pid: number): void => killPid(pid),
  /** Names a new session from its brief on the low model (autotitle.ts). Off under unit tests, whose scripted model must not answer it; a test that wants it sets it. */
  name: (process.env.NODE_TEST_CONTEXT !== undefined ? () => undefined : (ctx: Ctx, id: string, prompt: string, placeholder: string): void => void nameSession(ctx, id, prompt, placeholder)) as (ctx: Ctx, id: string, prompt: string, placeholder: string) => void }

/** E19: Stop all also covers Claude Code. Start, resume and steer refuse while halted; stop, status and logs stay open. */
export const HALTED = 'Tabs is stopped. Resume in Settings.'
export const assertRunning = (ctx: Ctx): void => { if (ctx.settings.get().halted) throw new HttpError(409, HALTED) }

export const CLI_MISSING = `Claude Code CLI not found. Install it with \`curl -fsSL https://claude.ai/install.sh | bash\` (or \`npm i -g @anthropic-ai/claude-code\`), then run \`claude\` once to sign in, or set the CLI path in ${SETTINGS_PATHS.engineSetup}.`
/** The SDK\'s "native binary not found" error becomes an actionable repair message. */
export const cliError = (e: unknown): string => (/Native CLI binary .* not found/s.test(errMsg(e)) ? CLI_MISSING : errMsg(e))

/** Async iterable that blocks until a message is pushed and ends on close: keeps the SDK process open for steering. */
export class PushQueue<T> implements AsyncIterable<T> {
  private q: T[] = []
  private waiting: ((r: IteratorResult<T>) => void)[] = []
  private closed = false
  push(v: T): boolean {
    if (this.closed) return false
    const w = this.waiting.shift()
    if (w) w({ value: v, done: false })
    else this.q.push(v)
    return true
  }
  close(): void {
    this.closed = true
    for (const w of this.waiting.splice(0)) w({ value: undefined, done: true })
  }
  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => (this.q.length ? Promise.resolve({ value: this.q.shift()!, done: false }) : this.closed ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => this.waiting.push(r))),
      return: async () => (this.close(), { value: undefined, done: true }),
    }
  }
}

interface Live {
  /** A session on another computer: the process (and its output position) this server drives. */
  remoteOf?: () => RemoteProcess | undefined
  query: Query
  input: PushQueue<SDKUserMessage>
  abort: AbortController
  /** The one shared record: every mutation goes through it, then `save`. */
  rec: Rec
  resumed: boolean
  /** The session ran under the owner's CLI login: its tokens are plan usage, not API dollars. Never set for other engines. */
  plan?: boolean
  done: boolean
  /** Started with allowDangerouslySkipPermissions (a bypass session): only such a process can be switched into bypass live. */
  bypassOk?: true
  /** The engine's `system/init` arrived: before it a steer at `now` has no turn to interrupt, so it is queued instead. */
  ready?: boolean
  /** Provider-error tries in a row (reset when a turn ends cleanly) and the timers that hold the session meanwhile (backoff, usage-limit wait). */
  retries?: number
  retryTimer?: NodeJS.Timeout
  limitTimer?: NodeJS.Timeout
  compactTimer?: NodeJS.Timeout
  /** Ends the usage-limit wait now (the timer calls it too). */
  liftLimit?: (early: boolean) => void
  /** Turns the provider refused again right after a limit lifted (retry.ts refusedDelay), and whether the turn now running is such a resumed one. */
  limitTries?: number
  afterLimit?: boolean
  /** The current limit wait is a snooze: nothing is sent at the reset time; the owner resumes. */
  snoozed?: boolean
  /** A crash restart is waiting out its backoff: messages are queued for the new process. */
  respawn?: () => void
  /** Waiting for a computer that is offline: drops the subscription to its next hello. */
  unwait?: () => void
  /** Resets the restart budget once the respawned process has run healthily for a while. */
  healthyTimer?: NodeJS.Timeout
  /** What a start was asked to do, until the process answered: a computer that was offline never saw it, so the respawn sends it again (not a bare "continue"). */
  start?: { first: string; addDirs?: string[]; extra?: Extra; by: By | null }
  /** This start told the worker what the last process lost (`Rec.cutOff`): settled once the engine answers. */
  toldCut?: boolean
  /** The start that resumed at a rewind point, to send again if that point turns out to be gone. */
  pinned?: Live['start']
  idleAt?: number
  /** Last hook or SDK message (watchdog). */
  activeAt?: number
  /** Interactive: a tool call is in flight since then (Claude Code's own timeout ends hung tools). */
  toolSince?: number
  /** The watchdog found Claude Code blocked on a terminal prompt and told the owner. */
  blocked?: boolean
  interrupted?: boolean
  /** An owner steer at priority `now` reached a turn in flight: the CLI aborts the tool or approval and ends that turn with a result of its own, which is not the end of the work. */
  steered?: boolean
  /** The last turn's result is in and nothing has started since (the end checkpoint may still hold `running`): a message `now` has nothing to cut, so its answer is a whole turn. */
  over?: boolean
  /** Bumped when the owner sends a message into a running turn (and when a queued one starts a turn): a pending end-of-turn seal that sees it changed does not publish idle. */
  seq?: number
  /** A turn ended with background tasks still running, so its finish was deferred to the turn that answers their notifications. */
  bgWait?: boolean
  /** The tasks ended but no follow-up turn started (the CLI had nothing to say): finish then. */
  bgTimer?: NodeJS.Timeout
  /** Fallback timer after such a result: no assistant message came within `timing.steerGraceMs` (the CLI folded the steer into the turn that just ended), so that turn really was the end. */
  steerEnd?: NodeJS.Timeout
  /** Main-thread tool calls in flight (a subagent's own calls carry a `parent_tool_use_id` and are not counted): when the last one answers, the session is between steps and held owner words go in (`deliverOwnerNow`). */
  mainTools?: Set<string>
  /** `apiKeySource` from this process's init: who pays says how long the prompt cache lives (cachettl.ts). */
  keySource?: string
  launchEnv?: Record<string, string | undefined>
  /** WebFetch/WebSearch calls in flight: their results are a stranger's words, so the session is tainted when one answers. */
  webTools?: Set<string>
  /** Monitor calls of this process: the task each one starts is reported as a plain shell (sdkmsgs.ts). */
  monitors?: Set<string>
  /** Main-thread commands and subagents in flight: an owner steer moves them to the background (steermove.ts). */
  movable?: Set<string>
  /** Main-thread tool calls that got their result (capped): a task launched by one of them and not in `bgLevel` is a foreground call that is over. */
  mainDone?: Set<string>
  /** Task ids of the latest `background_tasks_changed` of THIS process (REPLACE list): what the CLI itself holds in the background. Undefined until one arrives (older CLI); a restart is a new Live, so it starts empty. */
  bgLevel?: Set<string>
  /** Owner `next` messages already handed to the CLI (its own command queue) and not yet consumed: the uuid each carries, in order sent. The CLI echoes one back (replay-user-messages) when it takes it into a turn; that echo clears the tab's queued bubble. */
  inCli?: CliEntry[]
  /** The owner pressed Stop: `finish` keeps today's rule for what was still held. */
  ownerStop?: true
  /** Step text without the " · 12s" progress suffix. */
  base?: string
  /** Last viewport the owner reported. The SDK has no pty, so this is only recorded. */
  cols?: number
  rows?: number
  /** Interactive mode: the real `claude` TUI in a pty. `query` is a stub, so there are no events, no canUseTool gating and no turn-end signal (see spawnInteractive). */
  pty?: PtyProc
  /** Interactive: texts Tabs itself typed into the pty (steer, first prompt) and has already logged; the UserPromptSubmit hook for each is skipped, any other prompt was typed by the owner in the terminal. */
  typed?: { text: string; at: number }[]
  /** Interactive: tool_use ids shown as running (a Stop or a denied call ends them). */
  open?: Set<string>
  /** Interactive mode: clears the hooks tail and the startup timer. */
  unwatch?: () => void
  /** Assistant text streaming in (stream_event deltas): sent to the tab's live stream (codeBus 'partial'), never stored. */
  partial?: string
  partialAt?: number
  /** Context tokens of the last main-thread assistant message (input + cache): context % when getContextUsage is not there. */
  ctxTokens?: number
  /** The model and cached share of that same message: the window follows the model in use, which /model can change. */
  ctxModel?: string
  ctxCached?: number
}
/** The worker's whole last message per session (lastText is cut to 16 KB); the result keeps up to 100 KB of it. */
const lastFull = new Map<string, string>()
const livesByCtx = new CtxWeakMap<Map<string, Live>>()
/** The live session's shared record, if it is running. */
/** The live record's process handle (tests and the stale timer). */
export const liveOf = (ctx: Ctx, id: string): Live | undefined => livesOf(ctx).get(id)
export const liveRec = (ctx: Ctx, id: string): Rec | undefined => livesByCtx.get(ctx)?.get(id)?.rec
saveWith.liveRec = liveRec
export { save }
/** Last owner-reported viewport for a live session. */
export const termSize = (ctx: Ctx, id: string): { cols?: number; rows?: number } | undefined => {
  const l = livesByCtx.get(ctx)?.get(id)
  return l ? { cols: l.cols, rows: l.rows } : undefined
}
const livesOf = (ctx: Ctx): Map<string, Live> => livesByCtx.get(ctx) ?? (livesByCtx.set(ctx, new Map()), livesByCtx.get(ctx)!)
/** finish('idle') is waiting for its end checkpoint: out of `livesOf` but still reading `running`, so a stop has to find it here and replace that idle. */
const sealingByCtx = new CtxWeakMap<Map<string, Live>>()
const sealingOf = (ctx: Ctx): Map<string, Live> => sealingByCtx.get(ctx) ?? (sealingByCtx.set(ctx, new Map()), sealingByCtx.get(ctx)!)
/** The record such a session's idle is about to be saved from. It is not `liveRec` any more, but it has not ended either: `stop` still acts on it, and a change made only to the stored copy is written over. */
export const sealingRec = (ctx: Ctx, id: string): Rec | undefined => sealingOf(ctx).get(id)?.rec
/** Cumulative modelUsage already recorded, per session. */
const seen = new Map<string, Record<string, ModelUsage>>()
/** A new turn begins: fresh turn id, remember the brief. */
function beginTurn(ctx: Ctx, s: Rec, text: string, command = false): string {
  if (s.vcs === 'none') snapStart(ctx, s) // plain folder: list the files before the worker touches them
  lastFull.delete(s.id)
  s.turnId = uid().slice(0, 6)
  s.turnAt = clock.now()
  s.lastBrief = text
  delete s.suggestion // it was for the turn before
  delete s.error // same: an idle session that has one reads as failed (continue.ts)
  if (command) return text // a command must reach the CLI as typed: a note or a goal line in front would turn it into chat
  const undone = takeUndoNote(s.id) // the owner undid the last turn: the worker is told once
  const body = pinnedGoal(s, text) // a goal the engine does not hold itself rides every turn
  return undone ? `${undone}\n\n${body}` : body
}
const stale = (s: Rec, expected?: string): void => {
  if (expected && expected !== s.turnId) throw new HttpError(409, `Stale turn: expected ${expected} but the session is on turn ${s.turnId ?? '(none)'}; check code_status and retry`)
}

const userMsg = (text: string, priority?: 'now' | 'next', blocks?: readonly MsgBlock[], uuid?: string): SDKUserMessage => ({ type: 'user', ...(uuid ? { uuid: uuid as SDKUserMessage['uuid'] } : {}), message: { role: 'user', content: contentOf(text, blocks) as SDKUserMessage['message']['content'] }, parent_tool_use_id: null, ...(priority ? { priority } : {}) })

/** Pictures and PDFs of held messages stay in memory (base64 is too big for the record); after a restart they are re-read from the message's `refs`. */
const heldBlocks = new WeakMap<HeldMsg, MsgBlock[]>()
const blocksOf = (ctx: Ctx, s: Rec, m: HeldMsg): MsgBlock[] => heldBlocks.get(m) ?? (m.refs ?? []).flatMap((r) => { try { const { meta, bytes } = loadAttachment(ctx, s.id, r.id); const b = blockOf(meta, bytes); return b ? [b] : [] } catch { return [] } })
/** Hold a message behind the running turn, saved with the record so a restart or a dead process cannot lose it. */
function hold(ctx: Ctx, s: Rec, by: By, text: string, extra?: Extra): void {
  ;(s.held ??= []).push(heldOf(text, by, extra))
  save(ctx, s)
}
function heldOf(text: string, by: By, extra?: Extra): HeldMsg {
  const m: HeldMsg = { text, from: extra?.goal ? 'system' : by.from, ...(extra?.goal ? { goal: extra.goal } : {}), ...(by.cmd ? { cmd: true as const } : {}), ...(by.wait ? { wait: true as const } : {}), ...(by.botId ? { botId: by.botId } : {}), ...(by.name ? { name: by.name } : {}), ...(by.wakeOf ? { wakeOf: by.wakeOf } : {}), ...(extra?.tail ? { tail: extra.tail } : {}), ...(extra?.refs.length ? { refs: extra.refs } : {}) }
  if (extra?.blocks.length) heldBlocks.set(m, extra.blocks)
  return m
}

/** Who sent a message into a session. `terminal` is text that reached the TUI by some way Tabs did not send (typed in the terminal): never asserted as the owner. */
export type By = { from: 'owner' | 'bot' | 'system' | 'terminal'; /** The model gets the text but the owner's tab gets no row (a restart relay: status is a notice, not chat). */ quiet?: true; botId?: string; /** An outside agent's own name (it is not a Bot here). */ name?: string; /** The text is a slash command the engine runs: the row is shown as a command. */ cmd?: true; /** A helper's end (delegate.ts): this helper's id, so a held one can be taken back once the parent has read the result. */ wakeOf?: string; /** The owner's Queue follow-up: held until the turn ends. */ wait?: true }
export const note = (ctx: Ctx, s: Rec, text: string, by?: By, first?: boolean, attachments?: CodeAttachmentRef[]): void => void noteSeq(ctx, s, text, by, first, attachments)
/** `note`, answering the log position it got. */
export const noteSeq = (ctx: Ctx, s: Rec, text: string, by?: By, first?: boolean, attachments?: CodeAttachmentRef[]): number => addEvent(ctx, s.id, { kind: 'note', text, ...(by ? { from: by.from, ...(by.botId ? { botId: by.botId } : {}), ...(by.name ? { name: by.name } : {}), ...(by.cmd ? { cmd: true as const } : {}) } : {}), ...(first ? { first: true } : {}), ...(attachments?.length ? { attachments } : {}) }).seq
/** A row for who sent a message, unless the sender is a quiet system relay (the text still reaches the model). */
const senderRow = (ctx: Ctx, s: Rec, text: string, by?: By, first?: boolean, attachments?: CodeAttachmentRef[]): void => { if (!by?.quiet) note(ctx, s, text, by, first, attachments) }
/** `senderRow`, answering the log position of the row it wrote (none for a quiet relay). */
const senderSeq = (ctx: Ctx, s: Rec, text: string, by?: By, first?: boolean, attachments?: CodeAttachmentRef[]): number | undefined => (by?.quiet ? undefined : noteSeq(ctx, s, text, by, first, attachments))
/** Pending approval/question asks per session (prompts.ts keeps it): while any is open the session is `waiting`, whoever asks for `running`. */
export const pendingAsks = new WeakMap<Rec, CodeWaiting[]>()
/** Change state (status event on a real change) and flush the card. */
/** Hook-driven sessions never pump SDK messages, so the job's log only grows when we say so. waiting/idle = alive, not stalled. */
function beat(ctx: Ctx, s: Rec, say?: string): void {
  const idle = s.state === 'waiting' || s.state === 'idle'
  const waiting = s.state === 'waiting'
  const line = say ?? s.step ?? (s.state === 'waiting' ? 'Waiting for your approval' : s.state === 'idle' ? 'Turn finished' : 'working')
  try { ctx.tasks.touchHandle(`claude-code:${s.id}`, line, { idle, waiting }) } catch { /* not registered */ }
}
export function setState(ctx: Ctx, s: Rec, state: Rec['state']): void {
  if (state === 'running' && pendingAsks.get(s)?.length) state = 'waiting'
  if (s.state !== state) {
    s.state = state
    addEvent(ctx, s.id, { kind: 'status', state })
    beat(ctx, s)
    if (state === 'idle' || state === 'stopped') clearNotice(s) // a problem does not outlive the session's rest
    if (state === 'stopped' || state === 'failed') for (const id of s.decidedCards?.splice(0) ?? []) ctx.tx.update(id, { state: 'done', note: 'Session ended' })
  }
  save(ctx, s, true)
}

// ---- options ----
/** Coding sessions use only the project's own Claude Code setup: no ~/.claude settings, hooks, plugins, CLAUDE.md, and no MCP servers from user config (the project's .mcp.json is not loaded either: it needs an approval a session cannot give). The subscription login is not a settings file and keeps working. */
export const isolation = (global: boolean): Pick<Options, 'settingSources' | 'strictMcpConfig'> => (global ? { settingSources: ['user', 'project', 'local'] } : { settingSources: ['project', 'local'], strictMcpConfig: true })
/**
 * What Tabs adds to a NEW session's first message: the approval-card hint and the ship contract (commit, push, open a PR, end with a Branch / What changed / Verified report).
 * An owner-started session (origin 'user': the Sessions composer, the new-session shortcut) gets nothing: it is plain Claude Code, the owner talks to it like the terminal,
 * and commits or PRs happen when they ask in words. A Bot handing work to Claude Code needs the report and the ship rules, so Bot-started sessions keep both.
 */
export function briefFor(s: Rec, eng?: { hint: string }): { hint: string; contract?: string } | undefined {
  if (originOf(s) === 'user') return undefined
  const co = inCheckout(s) && !eng // a Bot-started session in the checkout: its own worktree comes first, so the branch contract (written for a made worktree) waits
  const withContract = !co && !!s.ship && !!s.branch && !s.contractSent && !s.sdkSessionId
  return { hint: `${eng?.hint ?? CARD_HINT}${co ? `\n${WORKTREE_HINT}` : ''}`, ...(withContract ? { contract: contractFor(s.ship!, s.branch!, s.engine) } : {}) }
}
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const serversOf = (m: unknown): Record<string, unknown> => Object.fromEntries(Object.entries(objOf(m)).filter(([, v]) => v && typeof v === 'object'))
const readJson = (f: string): Record<string, unknown> => { try { return objOf(JSON.parse(fs.readFileSync(f, 'utf8'))) } catch { return {} } }
/** The MCP servers of the plugins the user settings enable, named like the CLI does (`plugin:<plugin>:<server>`), `${CLAUDE_PLUGIN_ROOT}` expanded. */
function pluginMcpServers(settingsDir: string): Record<string, unknown> {
  const enabled = objOf(readJson(path.join(settingsDir, 'settings.json')).enabledPlugins)
  const installed = objOf(readJson(path.join(settingsDir, 'plugins', 'installed_plugins.json')).plugins)
  const out: Record<string, unknown> = {}
  for (const [id, on] of Object.entries(enabled)) {
    if (on !== true) continue
    const first = objOf(Array.isArray(installed[id]) ? (installed[id] as unknown[])[0] : undefined)
    const root = typeof first.installPath === 'string' ? first.installPath : undefined
    if (!root) continue
    const manifest = readJson(path.join(root, '.claude-plugin', 'plugin.json'))
    const file = readJson(path.join(root, '.mcp.json'))
    const declared = typeof manifest.mcpServers === 'object' ? manifest.mcpServers : file.mcpServers ?? file // .mcp.json is either `{ mcpServers: {...} }` or the bare map
    for (const [name, v] of Object.entries(serversOf(declared))) out[`plugin:${id.split('@')[0]}:${name}`] = JSON.parse(JSON.stringify(v).split('${CLAUDE_PLUGIN_ROOT}').join(JSON.stringify(root).slice(1, -1)))
  }
  return out
}
/**
 * The owner's MCP servers, passed explicitly so `strictMcpConfig` can stay on (a repo's own `.mcp.json` + enableAllProjectMcpServers never auto-starts a process): the user-level ones
 * (`$CLAUDE_CONFIG_DIR/.claude.json` or `~/.claude.json`, top-level `mcpServers`), the local-scope ones of this folder (`projects[folder].mcpServers`) and those of the enabled plugins.
 * `configDir` is the session's own config folder (an engine account's profile), not the server's.
 */
export function userMcpServers(home: string = os.homedir(), configDir: string | undefined = process.env.CLAUDE_CONFIG_DIR, folder?: string): NonNullable<Options['mcpServers']> {
  const j = readJson(configDir ? path.join(configDir, '.claude.json') : path.join(home, '.claude.json'))
  return { ...pluginMcpServers(configDir ?? path.join(home, '.claude')), ...serversOf(j.mcpServers), ...(folder ? serversOf(objOf(objOf(j.projects)[folder]).mcpServers) : {}) } as NonNullable<Options['mcpServers']>
}
/**
 * Owner sessions: Claude Code's own system prompt with nothing appended. An UNTAINTED owner session also gets the owner's own ~/.claude (CLAUDE.md, skills, commands, hooks, settings) and user-level MCP servers as in the terminal;
 * a tainted one (an import, or a Continue-on/fork of a session that read untrusted content) keeps the isolated setup, so the owner's allow rules, hooks and MCP never answer calls the taint rules must see.
 * Env stays Tabs' (childEnv strips credentials) and canUseTool stays the approval floor. Bot sessions keep `isolation`.
 */
/** An owner session starts in the repo checkout (like a terminal run); Claude makes its own worktree before editing. runner.handle follows EnterWorktree / ExitWorktree. */
export const WORKTREE_HINT = 'You start in the main checkout of this project, which belongs to the user. Before you edit files for a task, create your own git worktree with the EnterWorktree tool and work there; never edit the main checkout directly. Small read-only questions do not need a worktree. Commit your work on the worktree branch.'
/** The folder the CLI keys the transcript by: where the session was launched. After EnterWorktree rec.cwd is the worktree, but the CLI restores that from the transcript's worktree-state when it resumes from the launch folder (checked against SDK 0.3.307). */
export const sdkCwd = (s: Pick<Rec, 'cwd' | 'launchCwd'>): string => s.launchCwd ?? s.cwd
const inCheckout = (s: Rec): boolean => !s.scratch && !s.engine && s.madeWt === '' && !s.sdkSessionId
/** A session on another computer: that computer's own Claude Code setup applies (it never sees this server's config, MCP servers or settings paths). */
const remoteClaude = (ctx: Ctx, s: Rec): Pick<Options, 'systemPrompt'> & ReturnType<typeof isolation> => ({ ...(originOf(s) === 'user' ? { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const } } : {}), ...isolation(useGlobalSetup(ctx) || (originOf(s) === 'user' && !s.tainted)) })
export const plainClaude = (s: Rec, configDir?: string): Pick<Options, 'systemPrompt' | 'mcpServers'> & ReturnType<typeof isolation> => (originOf(s) === 'user' ? { systemPrompt: { type: 'preset', preset: 'claude_code', ...(inCheckout(s) ? { append: WORKTREE_HINT } : {}) }, ...(s.tainted ? isolation(false) : { settingSources: ['user', 'project', 'local'] as const, strictMcpConfig: true, mcpServers: userMcpServers(os.homedir(), configDir ?? process.env.CLAUDE_CONFIG_DIR, s.cwd) }) } : isolation(false))
/** Anti-goals, enforced in code: the runner never auto-approves anything, except bypassPermissions on a session the owner's switch allowed (`bypass`, decided by spawn from bypass.ts). */
export function assertSafe(o: Options, bypass = false): void {
  if (bypass) { if (o.permissionMode !== BYPASS || o.allowDangerouslySkipPermissions !== true) throw new Error('bypass needs permissionMode bypassPermissions with allowDangerouslySkipPermissions') }
  else if (o.permissionMode === 'bypassPermissions') throw new Error('bypassPermissions is not allowed')
  else if ('allowDangerouslySkipPermissions' in o) throw new Error('allowDangerouslySkipPermissions is not allowed')
  if ('allowedTools' in o) throw new Error('allowedTools is not allowed (it skips canUseTool)')
  for (const k of Object.keys(o.extraArgs ?? {})) if (!EXTRA_ARGS_OK.has(k)) throw new Error(`CLI flag --${k} is not one Tabs passes`)
  if (o.settings && typeof o.settings === 'object' && settingsGrantBypass(o.settings)) throw new Error('settings may not turn on bypassPermissions or auto mode')
}
/** Tabs's fixed deny list plus the owner's own (Settings), on both paths. */
/** `disabledSkills` (Settings > Chat) also hides each skill from the agent: Claude Code's own `Skill(name)` deny rule; a project's hidden skills ride the same way. */
export const denyRules = (ctx: Ctx, s?: Pick<Rec, 'repoId'>): string[] => [...DENY_RULES, ...(config(ctx).denyRules ?? []), ...(ctx.settings.get().disabledSkills ?? []).map((n) => `Skill(${n})`), ...skillDenyRules(ctx, s)]
/** The SDK's env replaces process.env: strip the Anthropic key variables and anything credential-named. Claude Code uses the CLI login only. */
/** `env -i` drops the TERM tmux sets, and the app has no locale when launched from Finder: without these the TUI renders plain, colorless and without box drawing. */
export function ttyEnv(e: Record<string, string | undefined>): Record<string, string | undefined> {
  const utf8 = (v?: string) => (v && /utf-?8/i.test(v) ? v : undefined)
  const lang = utf8(e.LC_ALL) ?? utf8(e.LANG) ?? 'en_US.UTF-8'
  return { ...e, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: lang, LC_ALL: lang, LC_CTYPE: lang }
}

export function buildEnv(_ctx: Ctx, _auth?: CodeConfig['auth']): Record<string, string | undefined> {
  return childEnv() // the session's shell must not inherit Tabs's credentials; the CLI login is the only auth
}

// ---- labels ----
const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const pathOf = (i: Record<string, unknown>): string | undefined => (typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : undefined)
const relTo = (cwd: string, p: string): string => {
  const r = path.isAbsolute(p) ? path.relative(cwd, p) : p
  return r.startsWith('..') ? p : r || p
}
/** The status line's label for a shell command: leading `cd <dir> &&` hops dropped, home as ~, long paths elided to their tail (brevity; the scrubber keeps paths whole, but a status line has 60 characters). */
export function commandLabel(cmd: string, home: string = os.homedir()): string {
  let c = cmd.trim()
  for (let m: RegExpExecArray | null; (m = /^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/.exec(c)); ) c = c.slice(m[0].length)
  if (home.length > 1) c = c.split(home).join('~')
  c = c.replace(/(^|\s)((?:~|\.{0,2})\/[^\s;&|]*)/g, (_m, sp: string, p: string) => `${sp}${p.length > 24 ? `…/${p.split('/').filter(Boolean).pop() ?? ''}` : p}`)
  return scrubSecrets(c).slice(0, 60).replace(/\[[a-z ]*$/, '').trimEnd()
}
export function stepOf(cwd: string, name: string, i: Record<string, unknown>): string {
  const p = pathOf(i)
  if (name === 'Bash') return `Running ${commandLabel(String(i.command ?? ''))}`
  if (EDIT.has(name)) return p ? `Editing ${relTo(cwd, p)}` : 'Editing'
  if (name === 'Read') return p ? `Reading ${relTo(cwd, p)}` : 'Reading'
  if (name === 'Grep' || name === 'Glob') return 'Searching'
  if (name === 'Agent' || name === 'Task') return 'Delegating'
  return stepPhrase(name)?.doing ?? 'Working' // a raw tool id never reaches the owner's status line
}
const addFile = (s: Rec, p: string): void => {
  const r = relTo(s.cwd, p)
  if (!s.files.includes(r) && s.files.length < 200) s.files.push(r)
}
const textOf = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')

// ---- message loop ----
type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean }

function handle(ctx: Ctx, l: Live, m: SDKMessage): void {
  const s = l.rec
  l.activeAt = clock.now()
  if (m.type === 'stream_event') return partialOf(l, m as unknown as Loose) // per token: no save, no job beat
  if ((m as { type: string }).type === 'tabs_event') return void addEvent(ctx, s.id, (m as unknown as { event: Parameters<typeof addEvent>[2] }).event) // an engine's own row (a picture, a compaction), in order with its messages
  if (answered(s, m as { type: string }, !!l.steered)) save(ctx, s)
  if (l.steerEnd && (m.type === 'assistant' || (m.type === 'system' && m.subtype === 'init'))) (clearTimeout(l.steerEnd), l.steerEnd = undefined) // the steered message is being worked on
  if ((m.type === 'assistant' && !(m as { parent_tool_use_id?: string | null }).parent_tool_use_id) || (m.type === 'system' && m.subtype === 'init')) l.over = false
  if (m.type === 'system' && m.subtype === 'init') {
    l.ready = true
    if (l.start?.extra?.goal && claimGoal(s, l.start.extra.goal.id)) save(ctx, s) // the process answered: the goal change that started it has been read
    delete l.start
    if (l.toldCut) { delete s.cutOff; l.toldCut = false }
    if (s.notice?.kind === 'offline') clearNotice(s) // the computer is back and the process answered
    if (s.remote && !s.engine && !s.model && !s.sdkSessionId && !claudeCodingModel(ctx, s) && !config(ctx).model) s.awayModel = m.model // asked for none: what Default is on that computer
    s.sdkSessionId = m.session_id
    if (!s.engine) l.keySource = (m as { apiKeySource?: string }).apiKeySource
    delete s.cleared
    delete s.forkOnResume // the fork has its own id now
    delete s.resumeAt // the truncated resume took
    s.model = m.model
    s.caps = mergeCaps(s.caps, capsFromInit(m as unknown as Loose), 'session') // names first; the session's own answers add descriptions
    if (typeof m.permissionMode === 'string') s.ccMode = m.permissionMode
    s.startedAt ??= clock.now()
    s.step = 'Thinking' // else the chip says Starting for the whole turn when it writes text only
    if (s.state !== 'waiting') setState(ctx, s, 'running')
    else save(ctx, s, true)
    if (!s.engine) void discoverLive(ctx, s, l.query)
  } else if (m.type === 'assistant') {
    delete s.error // the turn is progressing again
    const parent = (m as { parent_tool_use_id?: string | null }).parent_tool_use_id
    const subModel = parent && !s.engine ? (m.message as { model?: string }).model : undefined // what a subagent really runs on; another engine's messages carry the session's model, not the sub-agent's
    const onModel = subModel && !subModel.startsWith('<') ? { model: subModel } : {}
    if (s.state === 'idle' && !parent) (delete l.idleAt, setState(ctx, s, 'running')) // a background subagent talking between turns is not a turn: only the main thread's message (the CLI's follow-up) is
    if (!parent && m.uuid) s.lastAsst = m.uuid // rewind.ts: where "rewind to this turn" resumes
    if (!parent) {
      if (l.partial !== undefined) { delete l.partial; codeBus.emit('partial', s.id, null) } // the finished message replaces the streamed text
      const u = (m.message as unknown as { usage?: Record<string, number> }).usage
      const n = usageTokens(u)
      if (n > 0) { l.ctxTokens = n; l.ctxCached = cachedPct(u); l.ctxModel = (m.message as { model?: string }).model || l.ctxModel }
      if (!s.engine && n > 0) s.cacheTtlMs = cacheTtlOf(u, { keySource: l.keySource, plan: !!l.plan, env: l.launchEnv ?? {} }, s.cacheTtlMs)
    }
    for (const b of m.message.content as unknown as Block[]) {
      if (b.type === 'thinking' && b.thinking?.trim()) {
        const sub = trackSub(s, parent, b)
        addEvent(ctx, s.id, { kind: 'thinking', text: redactSecrets(b.thinking.slice(0, 8192)), ...(sub ? { agent: sub.name ?? 'subagent' } : {}), ...(parent ? { parent, ...onModel } : {}) })
      } else if (b.type === 'text' && b.text?.trim()) {
        const sub = trackSub(s, parent, {})
        if (!parent) (s.lastText = redactSecrets(b.text.slice(0, LAST)), lastFull.set(s.id, b.text)) // a subagent's words are never the session's reply
        addEvent(ctx, s.id, { kind: 'text', text: b.text.slice(0, 20_000), ...(sub ? { agent: sub.name ?? 'subagent' } : {}), ...(parent ? { parent, ...onModel } : {}) })
      } else if (b.type === 'tool_use' && b.id && b.name === 'SendUserMessage') { // --brief: Claude's message to the owner is a message, not a tool row
        const t = String((b.input ?? {}).message ?? (b.input ?? {}).content ?? '')
        if (t.trim()) { const sub = trackSub(s, parent, {}); addEvent(ctx, s.id, { kind: 'text', text: t.slice(0, 20_000), ...(sub ? { agent: sub.name ?? 'subagent' } : {}), ...(parent ? { parent, ...onModel } : {}) }); if (!parent) (s.lastText = redactSecrets(t.slice(0, LAST)), lastFull.set(s.id, t)) }
      } else if (b.type === 'tool_use' && b.id && b.name) {
        const input = b.input ?? {}
        noteUse(l.query, b.id, b.name, input)
        if (b.name === 'WebFetch' || b.name === 'WebSearch') (l.webTools ??= new Set()).add(b.id)
        if (b.name === 'Monitor') (l.monitors ??= new Set()).add(b.id)
        if (!parent && !s.engine && movable(b.name, input)) (l.movable ??= new Set()).add(b.id)
        if (!parent) { (l.mainTools ??= new Set()).add(b.id); l.toolSince ??= clock.now() } // a call is in flight: a quiet build or test run is not a stall (Codex sends nothing while a command runs); a turn cap, if the owner set one, still ends a hung one
        const sub = trackSub(s, parent, b)
        addEvent(ctx, s.id, { kind: 'tool_use', id: b.id, name: b.name, input: capEventInput(b.name, input), ...(sub ? { agent: sub.name ?? 'subagent' } : {}), ...(parent ? { parent, ...onModel } : {}) })
        l.base = s.step = stepOf(s.cwd, b.name, input)
        const p = EDIT.has(b.name) ? pathOf(input) : undefined
        if (p) addFile(s, p)
      }
    }
    save(ctx, s)
  } else if (m.type === 'user') {
    const echo = (m as { isReplay?: boolean; uuid?: string }).isReplay ? l.inCli?.findIndex((x) => x.uuid === (m as { uuid?: string }).uuid) ?? -1 : -1
    if (echo >= 0) { l.inCli!.splice(echo, 1); mirrorCli(s, l.inCli); save(ctx, s); addEvent(ctx, s.id, { kind: 'queue', state: 'sent', count: 1 }) } // the CLI took the owner's `next` message into a turn: its bubble stops saying queued
    const content = m.message.content
    let between = false // the last main-thread tool call just answered: only the model's next step is in flight
    for (const b of (Array.isArray(content) ? content : []) as unknown as Block[]) {
      if (b.type === 'tool_result' && b.tool_use_id) {
        if (l.webTools?.delete(b.tool_use_id)) { s.tainted = true; s.taintSources = [...new Set([...(s.taintSources ?? []), 'web'])] } // saved with the event below
        if (!m.parent_tool_use_id) void onResult(ctx, s.id, l.query, b.tool_use_id, b.content, !!b.is_error)
        const images = s.engine ? [] : keepImages(ctx, s.id, b.content) // a screenshot or an image Read: shown on its row
        addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: b.tool_use_id, ...outputTail(textOf(b.content)), isError: !!b.is_error, ...(images.length ? { images } : {}) })
        if (!m.parent_tool_use_id) { const d = (l.mainDone ??= new Set()); d.add(b.tool_use_id); if (d.size > 200) d.delete(d.values().next().value!) }
        l.movable?.delete(b.tool_use_id)
        if (!m.parent_tool_use_id && l.mainTools?.delete(b.tool_use_id) && !l.mainTools.size) { between = true; delete l.toolSince }
      }
    }
    const fp = (m.tool_use_result as { filePath?: unknown } | undefined)?.filePath
    if (typeof fp === 'string') addFile(s, fp)
    if (!s.engine && (m.tool_use_result as { worktreePath?: unknown } | undefined)?.worktreePath) void (s.remote ? Promise.resolve(false) : followWorktree(ctx, s, m.tool_use_result)).then((moved) => { if (!moved) return; save(ctx, s, true); if (canCheckpoint(ctx, s)) void openTurn(s.cwd, s.id).catch((e) => log.warn('cc', `checkpoint on entering the worktree: ${errMsg(e)}`)) }, (e) => log.warn('cc', `follow worktree: ${errMsg(e)}`)) // EnterWorktree / ExitWorktree; the session began in the checkout, so this turn's checkpoint starts here
    save(ctx, s)
    if (between && s.held?.length && !s.engine) deliverOwnerNow(ctx, l) // Claude Code only: other engines' abort-and-answer is not verified
  } else if (m.type === 'tool_progress') {
    s.step = `${l.base ?? stepPhrase(m.tool_name)?.doing ?? 'Working'} · ${Math.round(m.elapsed_time_seconds)}s`
    save(ctx, s)
  } else if (m.type === 'result') {
    if (!s.engine) contextOf(ctx, l, m.modelUsage ?? {})
    result(ctx, l, m)
    if (!s.engine) void refreshStatusLine(ctx, s).catch(() => {})
  }
  else if ((m as { type: string }).type === 'active_goal') { if (syncGoal(s, (m as unknown as { value: { condition: string; iterations: number; last_reason?: string } | null }).value)) save(ctx, s, true) }
  else if ((!s.engine || (m as { type: string }).type === 'prompt_suggestion') && otherMessage(ctx, s, m as unknown as Loose, { discover: () => void discoverLive(ctx, s, l.query), monitor: (id) => !!l.monitors?.has(id) })) save(ctx, s) // everything else Claude Code sends: never dropped
  if (m.type === 'system' && (m as { subtype?: string }).subtype === 'background_tasks_changed' && Array.isArray((m as { tasks?: unknown }).tasks)) l.bgLevel = new Set(((m as unknown as { tasks: Loose[] }).tasks).map((x) => String(x.task_id ?? x.id ?? '')))
  if (m.type === 'system' && (m as { subtype?: string }).subtype === 'compact_boundary') { const post = (m as unknown as { compact_metadata?: { post_tokens?: number } }).compact_metadata?.post_tokens; l.ctxTokens = post && post > 0 ? post : undefined; delete l.ctxCached; askContext(ctx, l) } // the pre-compaction count must not come back from a failed getContextUsage; post_tokens leaves out the system prompt and tools, so Claude Code is asked for the full count
  if (l.bgWait && m.type === 'system') bgDrained(ctx, l)
  beat(ctx, s, l.base ?? s.step ?? 'working') // keeps idle/waiting: a bare touch after the result would clear idleAt
}

/** Streamed text of the turn in flight, to the tab's live stream at most every 80 ms. Subagent text arrives whole. */
function partialOf(l: Live, x: Loose): void {
  if (x.parent_tool_use_id) return
  const e = (x.event ?? {}) as { type?: string; delta?: { type?: string; text?: string } }
  if (e.type === 'message_start') l.partial = ''
  else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') l.partial = ((l.partial ?? '') + (e.delta.text ?? '')).slice(-20_000)
  else return
  const now = clock.now()
  if (l.partial && now - (l.partialAt ?? 0) >= 80) { l.partialAt = now; codeBus.emit('partial', l.rec.id, l.partial) }
}
/** Context %: the last main-thread message's tokens over its own model's window, then getContextUsage() for Claude Code's own count while the query is open. */
function contextOf(ctx: Ctx, l: Live, mu: Record<string, ModelUsage>): void {
  const s = l.rec
  if (l.ctxTokens) s.context = ctxOf(l.ctxTokens, windowFor(l.ctxModel, mu, s.model), { ...(l.ctxCached !== undefined ? { cachedPct: l.ctxCached } : {}) })
  askContext(ctx, l)
}
/** Claude Code's own count and categories (its `/context`), while the query is open. */
function askContext(ctx: Ctx, l: Live): void {
  const s = l.rec, q = l.query as Partial<Query>
  if (typeof q.getContextUsage !== 'function') return
  void q.getContextUsage().then((u) => { const breakdown = partsOf(u.categories); s.context = { pct: Math.round(u.percentage), tokens: u.totalTokens, max: u.maxTokens, ...(breakdown.length ? { breakdown } : {}), ...(l.ctxCached !== undefined ? { cachedPct: l.ctxCached } : {}) }; save(ctx, s) }).catch(() => { /* closed: a Bot session shuts at its turn's end */ })
}

/** Live (pty) sessions get no SDK result: sum the transcript's per-message usage (one line per content block, so once per message id). Tokens only: no ctx.usage.record, because the billing source (login vs API key) is unknown here and a guessed price would feed the budget. */
function transcriptTokens(file: unknown, root: string): { tokens: Rec['tokens']; last: number; cached?: number; model?: string } | undefined {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !file.endsWith('.jsonl') || !path.resolve(file).startsWith(root + path.sep)) return undefined // hook payload is not trusted to name any file
  const tot = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const ids = new Set<string>()
  let last = 0, cached: number | undefined, model: string | undefined
  let raw: string
  try { if (fs.statSync(file).size > 50e6) return undefined; raw = fs.readFileSync(file, 'utf8') } catch { return undefined } // ponytail: whole-file read per turn, 50 MB cap; tail by offset if transcripts get huge
  for (const ln of raw.split('\n')) {
    let m: { type?: string; message?: { id?: string; model?: string; usage?: Record<string, number> } }
    try { m = JSON.parse(ln) } catch { continue }
    const u = m.message?.usage
    if (m.type !== 'assistant' || !u || (m.message!.id && ids.has(m.message!.id))) continue
    if (m.message!.id) ids.add(m.message!.id)
    tot.input += u.input_tokens ?? 0
    tot.output += u.output_tokens ?? 0
    tot.cacheRead += u.cache_read_input_tokens ?? 0
    tot.cacheWrite += u.cache_creation_input_tokens ?? 0
    last = usageTokens(u)
    cached = cachedPct(u)
    model = m.message?.model || model
  }
  return { tokens: tot, last, cached, model }
}

/** Record per-model usage deltas and token totals from a result's cumulative modelUsage. */
function accrue(ctx: Ctx, l: Live, mu: Record<string, ModelUsage>): void {
  const s = l.rec
  const prev = seen.get(s.id) ?? (l.resumed ? undefined : {}) // a resumed session's first totals include earlier spend: baseline only
  const tot = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const [model, u] of Object.entries(mu)) {
    tot.input += u.inputTokens
    tot.output += u.outputTokens
    tot.cacheRead += u.cacheReadInputTokens
    tot.cacheWrite += u.cacheCreationInputTokens
    if (!prev) continue
    const p = prev[model]
    const d = (a: number, b?: number) => Math.max(0, a - (b ?? 0))
    const tokens = { input: d(u.inputTokens, p?.inputTokens), output: d(u.outputTokens, p?.outputTokens), cacheRead: d(u.cacheReadInputTokens, p?.cacheReadInputTokens), cacheWrite: d(u.cacheCreationInputTokens, p?.cacheCreationInputTokens), serverTools: d(u.webSearchRequests, p?.webSearchRequests) }
    if (Object.values(tokens).some((n) => n > 0)) ctx.usage.record({ agentId: s.agentId, source: 'claude-code', model, tokens, sessionId: s.id, ...(s.fast ? { tier: 'fast' } : {}), ...(l.plan ? { billing: 'subscription' as const } : {}) })
  }
  seen.set(s.id, mu)
  if (Object.keys(mu).length) s.tokens = tot
}

const GIT_TAIL = 'A check not shown in its output was not run.'
const gitDown = (e: unknown): string => {
  const x = e as { code?: string; stderr?: unknown }
  return /not a git repository/i.test(String(x.stderr)) ? `Git: not in a git repo, so there is no commit count; judge the work from the files themselves. ${GIT_TAIL}` : `Git: couldn't be read (${x.code === 'ETIMEDOUT' ? 'it timed out' : 'an error'}), so there is no claim either way. ${GIT_TAIL}`
}
const gitLine = (dirty: boolean, c: string[]): string => redactSecrets(`Git: ${c.length ? `${c.length} commit${c.length > 1 ? 's' : ''} since it started (${c.slice(0, 3).join('; ')}); ` : 'no commits since it started; '}${dirty ? 'uncommitted changes remain' : 'working tree clean'}.${c.length ? '' : ' Work on files outside this repo does not show here.'} ${GIT_TAIL}`)
const remoteGit = (): string => `Git: not checked, this session runs on another computer whose folder this server cannot read, so there is no claim either way. ${GIT_TAIL}`
const gone = (): string => `Git: couldn't be read (the folder is gone), so there is no claim either way. ${GIT_TAIL}`

/** A plain folder has no git: say so, and give the file counts the server measured. */
const plainEvidence = (s: Rec): string => `Files: ${s.result?.plain ? `${plainSummary(s.result.plain)} in the last turn` : 'not measured'} (a plain folder, not a git repo: no commits, branches or pull requests exist here).`

/** Git facts for an ended session: commits since it started and whether files are uncommitted. Read-only; says so when the folder is not a repo. Blocks the event loop while git runs: the event path uses `evidenceOfAsync`. */
export function evidenceOf(s: Rec): string {
  if (s.vcs === 'none') return plainEvidence(s)
  if (s.remote) return remoteGit()
  if (!fs.existsSync(s.cwd)) return gone()
  let dirty: boolean
  try { dirty = !!execFileSync('git', ['status', '--porcelain'], { cwd: s.cwd, env: readEnv(repoExecPairsSync(s.cwd)), timeout: timing.gitMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() } catch (e) { return gitDown(e) }
  return gitLine(dirty, commitsSince(s.cwd, s.startedAt ?? s.createdAt))
}

/** `evidenceOf` without freezing the server: each git call is bounded by `timing.gitMs`, and nothing else waits on it. */
export async function evidenceOfAsync(s: Rec): Promise<string> {
  if (s.vcs === 'none') return plainEvidence(s)
  if (s.remote) return remoteGit()
  if (!fs.existsSync(s.cwd)) return gone()
  let dirty: boolean
  try { dirty = !!(await promisify(execFile)('git', ['status', '--porcelain'], { cwd: s.cwd, env: readEnv(await repoExecPairs(s.cwd)), timeout: timing.gitMs, encoding: 'utf8' })).stdout.trim() } catch (e) { return gitDown(e) }
  return gitLine(dirty, await commitsSinceAsync(s.cwd, s.startedAt ?? s.createdAt))
}

/** Phone push for a session the Bot will not be woken about (a plan Bot, or a restart). Not for an owner-opened session: it would ping every turn and eat the push budget approvals use. No worker text, no tool names. */
function pushEnded(ctx: Ctx, s: Rec, what: string): void {
  if (originOf(s) !== 'agent') return
  void Promise.resolve(ntfyNotifier.push(ctx, s.agentId, { title: engineLabel(s), message: `"${s.title}" ${what.split(/[:;]/)[0]}`, click: `boathouse://chat/${s.agentId}` })).catch(() => {})
}

/** Is this "what" a wait for the owner (the card and approval push already exist) rather than an end? */
const waitingOn = (what: string): boolean => /^is waiting/.test(what)

/** Measure the task (server facts, never the worker's word) and store result and phase. Never throws; returns the record it saved. */
const measuring = new Map<string, Promise<unknown>>()
/** Resolves when a measure() in flight for this session has saved (discard waits so a late write cannot undo its cleanup). */
export const settled = async (id: string): Promise<void> => void (await measuring.get(id)?.catch(() => {}))
export function measure(ctx: Ctx, s: Rec, quiet = false, noPr = false): Promise<Rec> {
  const p = measureNow(ctx, s, quiet, noPr)
  measuring.set(s.id, p)
  void p.finally(() => { if (measuring.get(s.id) === p) measuring.delete(s.id) })
  return p
}
/** Facts for a session on another computer, read there through the daemon (its permission check applies; a refusal, timeout or offline machine throws into measureNow's catch and leaves no facts). Fewer than gather(): no base diff, push or PR check, and untracked files are not counted. ponytail: one shell round trip; per-command calls if output grows. */
export async function gatherRemote(ctx: Ctx, s: Rec, message?: string): Promise<CodeResult | undefined> {
  if (!s.machineId) return undefined
  const since = new Date(s.startedAt ?? s.createdAt).toISOString()
  const r = await remoteExec(ctx, s.machineId, `git rev-parse --abbrev-ref HEAD && echo @@ && git status --porcelain && echo @@ && git log --oneline --since=${shq(since)} && echo @@ && git diff --shortstat HEAD`, s.cwd)
  if (r.exitCode !== 0) return undefined
  const [branch = '', status = '', log = '', stat = ''] = r.stdout.split('@@\n')
  const n = (re: RegExp): number => Number(re.exec(stat)?.[1] ?? 0)
  const b = branch.trim()
  return { ...s.result, at: clock.now(), ...(message !== undefined ? { message: capMessage(message) } : {}), ...(b && b !== 'HEAD' ? { branch: b } : {}), dirty: !!status.trim(), commitsAhead: log.split('\n').filter(Boolean).length, filesChanged: n(/(\d+) files? changed/), insertions: n(/(\d+) insertions?/), deletions: n(/(\d+) deletions?/), reviewOn: 'local' }
}
async function measureNow(ctx: Ctx, s: Rec, quiet: boolean, noPr: boolean): Promise<Rec> {
  const msg = lastFull.get(s.id) ?? s.lastText
  lastFull.delete(s.id)
  try {
    const stored = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id)
    const cur = stored ?? s
    const result = cur.vcs === 'none' ? await measurePlain(ctx, cur, msg) : cur.remote ? await gatherRemote(ctx, cur, msg) : await gather({ cwd: cur.cwd, branch: cur.branch, ship: cur.ship, prev: cur.result, message: msg, now: clock.now(), fallbackBase: repoOf(ctx, cur.repoId)?.base, noPr })
    if (!result) return cur // a remote folder the daemon could not read (not a repo): no facts, as before
    // Git took a while: a resume, a discard or a steer may have changed the record meanwhile. Merge only the measured facts into the latest copy; writing back the one read before the await would undo them.
    const now = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id)
    if (stored && !now) return cur // deleted while git ran: saving would bring the session back
    const latest = now ?? cur
    latest.result = result
    save(ctx, latest, true)
    return latest
  } catch (e) { if (!quiet) log.error('claude-code', '[claude-code] facts failed:', { extra: errMsg(e) }) }
  return s
}

/** A turn ended, failed or was cut: measure, then tell the owner (a wait for the owner is not an end: its card and push exist). */
export async function conclude(ctx: Ctx, s: Rec, what: string): Promise<void> {
  if (waitingOn(what)) return
  const m = await measure(ctx, s)
  if (m.settleQuiet && !/^(failed|was interrupted)/.test(what)) { // a quiet scheduled run leaves no session behind
    const { wantsSettle } = await import('./routinerun.js')
    if (wantsSettle(m)) return void (await import('./finish.js')).discard(ctx, m.id).catch(() => undefined)
  }
  deliver(ctx, m, what)
}

/** Every line quoted: a quote block cannot be closed from inside, so the worker's text cannot pose as the measured block or the delimiter above it. */
const quote = (m: string): string => m.replace(/^/gm, '> ')

/** The owner's notice text: measured facts first (labelled as measured), then the worker's own message (labelled as its claim). */
export function noticeText(ctx: Ctx, s: Rec, what: string): string {
  const r = s.result
  const branch = s.branch ?? r?.branch
  const where = `${repoLabel(ctx, s)}${branch && !s.scratch ? ` \u00b7 ${branch}` : ''}${s.remote ? ` on ${machineLabel(ctx, s.machineId)}` : ''}`
  const failed = /^failed/.test(what)
  const cut = /^was interrupted by a server restart/.test(what)
  const flat = (x: string, n = 500): string => x.replace(/\s+/g, ' ').trim().slice(0, n) // one line: a title or reason cannot add lines of its own to the notice
  const why = failed ? flat(what.replace(/^failed( to start)?: /, '')) : undefined
  const who = `${engineLabel(s)}${s.parent?.agentId.startsWith('outside:') ? ` (started by ${flat(s.parent.name ?? 'an outside agent', 80)})` : ''}`
  // A clean finish with a measured result already has its "Ready for review" card (state and facts): this note then carries only the PR line and what the worker said, so one finish is announced once.
  const carded = !failed && !cut && s.phase === 'ready' && !!r
  const head = failed ? `${who} ${/^failed to start/.test(what) ? 'could not start' : 'failed on'} "${flat(s.title, 200)}" (${where})` : cut ? `${who} was interrupted by a server restart on "${flat(s.title, 200)}" (${where})` : carded ? `Last message from ${who} on "${flat(s.title, 200)}"` : `${who} finished "${flat(s.title, 200)}" (${where})`
  const msg = r?.message ?? s.lastText
  const parts = [...(why ? [`Reason: ${why}`] : []), ...(cut ? ['Its work is kept. Resume continues it.', `The turn in progress was cut off${s.sdkSessionId ? '' : ' before it reported a session id, so Resume starts over from its first brief'}.`] : []), ...(carded ? [] : [measuredLine(r)]), ...[prLine(r)].filter((x): x is string => !!x)]
  if (carded && !msg && !parts.length) return ''
  return redactSecrets(`${head}\n${parts.join('\n\n')}${msg ? `\n\n--- the worker's final message (its claim, not checked) ---\n\n${quote(msg)}` : ''}`)
}

/** How a session's end reaches the owner: a clean end wakes the Bot to say it in words (no raw line); a failure or restart cut posts its notice. Never throws. */
export function deliver(ctx: Ctx, s: Rec, what: string): void {
  if (waitingOn(what)) return
  try {
    // No worker text reaches the Bot: the note names only the session and the server's own wording (what is fixed text for ends and restarts; a failure's reason stays in the owner's notice). The Bot reads the report through claude_code_status, which taints the turn.
    const kind = /^failed/.test(what) ? 'failed' : /^was interrupted/.test(what) ? 'was interrupted by a server restart' : 'ended'
    const note = `${engineLabel(s)} session ${s.id} ${kind}. The owner already has the full report and result card in this chat; do not retell it unless asked.`
    pushEnded(ctx, s, what)
    const bots = new Set([s.agentId, ...(s.bots ?? [])]) // the home chat and every Bot the owner handed it to
    if (originOf(s) === 'user' && kind === 'ended') { // the owner started it: the host Bot (and any "With" Bot) says how it went; "Don't" in Settings keeps it quiet
      if (ctx.settings.pluginSetting('claude-code', 'codingReportTo') !== 'none') wakeBots(ctx, s, 'finished')
      return
    }
    // A clean end posts no raw line: the Bot is woken and says it in plain words (botwake.ts). Only a failure or a restart cut keeps its notice.
    // A failure already has its Inbox row (codeinbox.ts, with the reason): the long notice would say it twice. A restart cut keeps its notice (what was lost).
    if (kind !== 'ended' && !(kind === 'failed' && s.phase === 'failed')) { const text = noticeText(ctx, s, what); if (text) for (const b of bots) postInstead(ctx, b, text) }
    const woken = kind === 'was interrupted by a server restart' ? [] : wakeBots(ctx, s, kind === 'failed' ? 'failed' : 'finished')
    for (const b of bots) if (!woken.includes(b) && !ctx.suggestions.pendingNotices(b).includes(note)) ctx.suggestions.addNotice(b, note) // once: the turn end and the idle close both report
  } catch { /* no agent or transcript (tests, boot): the card still shows the result */ }
}

function result(ctx: Ctx, l: Live, r: Extract<SDKMessage, { type: 'result' }>): void {
  const s = l.rec
  l.mainTools?.clear(); l.movable?.clear(); delete l.toolSince // a cut call never answers
  const mu = r.modelUsage ?? {}
  const empty = r.total_cost_usd === 0 && r.num_turns === 0 // a zeroed result (e.g. after interrupt) must not reset totals or the usage baseline
  if (!empty) {
    s.turns += r.num_turns
    s.costUsd = Math.max(s.costUsd, r.total_cost_usd)
    accrue(ctx, l, mu)
  }
  let err: string | undefined
  if (r.subtype !== 'success') err = r.errors?.length ? r.errors.join('; ') : r.subtype
  else if (r.is_error) err = r.result
  const cut = !!l.interrupted && (r.subtype === 'error_during_execution' || !err) // Stop, then a result that reads success, is still the stop's result; a real error stays a failure
  if (cut) err = undefined // the result of our own interrupt
  if (err && pinLost(ctx, l, err)) return
  if (!err) delete l.pinned
  const cutBySteer = l.steered && !l.interrupted && !cut && (r.subtype === 'success' || r.subtype === 'error_during_execution') // our steer aborted the turn: the message it carries is still to be worked on
  addEvent(ctx, s.id, { kind: 'result', costUsd: r.total_cost_usd, turns: r.num_turns, durationMs: r.duration_ms, subtype: r.subtype, ...(cut ? { stopped: true as const } : err && !cutBySteer ? { failed: true as const } : cutBySteer ? { steered: true as const } : {}) }) // the divider says stopped or failed, never finished
  const byOwner = !!l.interrupted
  l.interrupted = false
  if (err && !byOwner && freshOnLost(ctx, l, err)) return
  if (err && !byOwner && isTransient(err) && retryInPlace(ctx, l, err)) { clearTimeout(l.steerEnd); l.steerEnd = undefined; l.steered = false; return }
  if ((l.steered || (l.inCli?.length && !err)) && !byOwner && (r.subtype === 'success' || r.subtype === 'error_during_execution')) { // the CLI's abort of the tool or approval our steer interrupted, or the turn ended with an owner `next` message still in its queue (no tool result came for it to ride): wait for the CLI to answer it as the next turn
    l.steered = false
    if (s.state === 'waiting' && !pendingAsks.get(s)?.length) (delete s.waiting, setState(ctx, s, 'running')) // the aborted approval is no longer open
    delete s.error
    clearTimeout(l.steerEnd)
    l.steerEnd = setTimeout(() => { l.steerEnd = undefined; if (!l.done) endResult(ctx, l, err, false) }, timing.steerGraceMs)
    l.steerEnd.unref?.()
    return
  }
  endResult(ctx, l, err, byOwner)
}
/** The turn ended in an error and the process stays up: the job's row stays open, and whoever follows it hears that this turn failed. */
function turnFailed(ctx: Ctx, s: Rec, err: string): void {
  try { ctx.tasks.turnFailed(`claude-code:${s.id}`, err, `${s.turnId ?? ''}@${s.turnAt ?? s.turns}`) } catch { /* not registered */ }
  env.report(ctx, s, `failed: ${err}`)
}
function endResult(ctx: Ctx, l: Live, err: string | undefined, byOwner: boolean): void {
  const s = l.rec
  l.over = true
  const limited = !!err && !byOwner && !l.pty && isUsageLimit(err)
  const mode = ctx.settings.get().codeLimitRecovery
  let at = limited && mode !== 'off' ? resetAt(err!, clock.now()) : undefined
  if (limited && mode !== 'off' && !at && l.afterLimit) { // a turn sent right after the limit lifted was refused again: 2, 5, 15 minutes
    const d = refusedDelay(l.limitTries ?? 0)
    if (d !== undefined) { l.limitTries = (l.limitTries ?? 0) + 1; at = clock.now() + d }
  }
  if (at) { markLimited(limitKey(s), at); return pauseUntilReset(ctx, l, at, mode === 'snooze') }
  clearTimeout(l.steerEnd) // a result the owner's interrupt caused must not leave an older timer to close the session later
  l.steerEnd = undefined
  if (!byOwner) dropInCli(ctx, l, false) // an owner Stop leaves them: the CLI runs its queue as the next turn, and the echo clears each bubble
  if (err) (s.error = err, sayLog(ctx, s, `Turn ended: ${err}`)) // the error bar shows it
  else delete s.error
  delete s.waiting
  delete l.base
  if (!err && !byOwner) return turnEnded(ctx, l)
  settleForeground(ctx, l) // a stopped or failed turn waits for nothing either
  delete s.step
  l.idleAt = clock.now()
  sealThen(ctx, l, () => {
    setState(ctx, s, 'idle')
    const more = flushQueued(ctx, l)
    if (byOwner) void measure(ctx, s, true)
    else if (!more) { if (err) turnFailed(ctx, s, err); else env.report(ctx, s, 'finished its turn') }
  })
}

/**
 * Owner words typed at priority `next` while a Claude Code turn runs go straight into the CLI's own command queue (`steer`), as Claude Code does for a message typed mid-turn: the CLI attaches the text to the next
 * tool result of the SAME turn as its own block under "The user sent a new message while you were working" (no abort, no new turn), or runs it as the next turn when the turn ends with no tool result to carry it
 * (live, 2.1.334: sonnet and haiku both acted on it within the turn). It used to be held here because text filed inside a tool_result was once skipped as an injection; the CLI's framing now says it is the user's.
 * What stays held here is what the CLI cannot take yet: a session still starting or in a restart backoff, a goal change, an engine without a native queue, and a Bot's or outside agent's text (it never rides a running turn). Codex steers natively too (`turn/steer`, query.ts), so its owner `next` words skip this hold.
 * Held text is saved with the record and goes out as a plain user message at the first of: the next step boundary (`deliverOwnerNow`), "Send now", or the turn's end (here).
 * Returns true when a turn was started, so the caller does not tell the Bot the session finished.
 */
function flushQueued(ctx: Ctx, l: Live): boolean {
  const s = l.rec
  if (l.pty && s.held?.length && ownerTyping(s)) return false // the owner is mid-line in the terminal: keep holding (tick tries again)
  if (l.done || s.state !== 'idle' || s.queuePaused) return false
  let p = takeHeld(ctx, s)
  while (p?.q[0]?.goal && !claimGoal(s, p.q[0].goal.id)) { save(ctx, s); p = takeHeld(ctx, s) } // this goal change already reached the engine (before a restart, resume or move): never again
  if (!p) return false
  const g = p.q[0]?.goal
  if (g) save(ctx, s)
  l.seq = (l.seq ?? 0) + 1
  l.over = false
  let first = true
  const turn = (t: string, command = false): string => { const r = first ? beginTurn(ctx, s, t, command) : t; first = false; return r }
  if (g) l.input.push(markGoal(userMsg(turn(goalLine(g.text), true)), g.text)) // a goal change is a message of its own, as the engine's own command: no pin, note or words in front of it
  else {
    if (l.pty) { const pty = l.pty; (l.typed ??= []).push({ text: p.joined, at: clock.now() }); void (async () => { pty.write(p.joined); await new Promise((r) => setTimeout(r, timing.submitMs)); pty.write('\r') })() } // a held Bot message is typed only now, at idle
    else { handed(s, p.q); l.input.push(userMsg(turn(p.joined, !!p.q[0]?.cmd) + p.tails, undefined, p.blocks.length ? p.blocks : undefined)) }
    s.lastBrief = p.joined
  }
  delete l.idleAt
  l.activeAt = clock.now()
  s.step = 'Thinking'
  setState(ctx, s, 'running')
  return true
}

/** What is held, as one message: pieces joined in the order sent, a sender label on each once both sides spoke, files with it. `only` limits the take; a Bot's text waits while the owner's plan is open. Undefined = nothing to send. */
function takeHeld(ctx: Ctx, s: Rec, only?: (m: HeldMsg) => boolean, auto = false, peek = false): { q: HeldMsg[]; joined: string; tails: string; blocks: MsgBlock[] } | undefined {
  const all = s.held ?? []
  let q = only ? all.filter(only) : [...all]
  if (q.some((m) => m.from === 'bot') && planOpen(ctx, s)) q = q.filter((m) => m.from !== 'bot') // a Bot's or outside agent's text must not answer the owner's plan: it waits, with its own files, until the owner has
  const c = q.findIndex((m) => m.cmd || m.goal) // a goal change is a message of its own too (the engine's `/goal`, never joined into words); a slash command is a message of its own: chat before it goes first, it waits for its turn, and nothing is joined to it. `auto` (a step boundary) never delivers one: it runs when the turn ends
  if (c === 0) q = auto ? [] : [q[0]!]
  else if (c > 0) q = q.slice(0, c)
  if (!q.length) return undefined
  const rest = all.filter((m) => !q.includes(m))
  if (!peek) { if (rest.length) s.held = rest
    else (delete s.held, delete s.queuePaused) }
  const mixed = new Set(q.map((m) => (m.from === 'bot' ? `bot:${m.botId}` : m.from))).size > 1 // both sides spoke: say who said each piece
  const joined = q.map((m) => (m.from === 'bot' ? fromLine(ctx, m, m.text) : mixed ? `[${senderOf(ctx, m)}] ${m.text}` : m.text)).join('\n\n') // non-owner text always carries its sender
  const owners = q.filter((m) => m.from === 'owner').length
  if (owners && !peek) addEvent(ctx, s.id, { kind: 'queue', state: 'sent', count: owners }) // the tab clears its queue from this, not from guessing at turn ends
  return { q, joined, tails: q.map((m) => m.tail ?? '').join(''), blocks: q.flatMap((m) => blocksOf(ctx, s, m)) }
}

/**
 * Owner words this server holds (not the CLI's queue: see `flushQueued`) go to the model now, as a priority-`now` user message. At a step boundary (the last main-thread tool call just answered) nothing but the model's own next
 * step is in flight, so the CLI cuts only that step and answers the message as a real user turn (live check, haiku, SDK 0.3.307: an abort result, then the reply; `next` at the same point
 * was read one step late). `force` ("Send now") also cuts a call still running and closes an approval it was parked on, like Cmd+Enter. Only the owner's words: a Bot's keep waiting for the turn's end.
 */
function deliverOwnerNow(ctx: Ctx, l: Live, force = false): boolean {
  const s = l.rec
  if (l.done || l.pty || s.queuePaused || !l.ready || l.steered || l.steerEnd || l.interrupted || l.respawn || l.retryTimer || l.limitTimer) return false
  const asks = pendingAsks.get(s) ?? []
  if (s.state !== 'running' && !(force && s.state === 'waiting')) return false
  if (asks.length && !force) return false
  const p = takeHeld(ctx, s, (m) => m.from === 'owner' && (force || !m.wait), !force)
  if (!p) return false
  l.seq = (l.seq ?? 0) + 1
  l.steered = !l.over // the CLI's abort answers with a result that is not the end of the work (result())
  l.over = false
  if (force) for (const a of asks) if (a.approvalId) ctx.gate.skip(a.approvalId, 'You steered')
  handed(s, p.q)
  l.input.push(userMsg(p.joined + p.tails, 'now', p.blocks.length ? p.blocks : undefined))
  s.lastBrief = p.joined
  save(ctx, s)
  return true
}

const canMove = (l: Live): boolean => !l.rec.engine && !l.pty && l.ready === true && l.rec.state === 'running' && !!l.movable?.size

/**
 * "Send now" for words the CLI already holds in its own queue (Claude Code's `sendQueuedNow`): abort the step in flight and let the CLI run its queue, in order, as the next turn. The CLI keeps queued commands across an
 * interrupt (live check, 2.1.334: the interrupt receipt, an abort result, a new init, then the queued message echoed and answered). `text` joins the queue last so the order sent holds; the abort result is not the end of the work.
 */
async function sendNowQueued(ctx: Ctx, l: Live, text?: string, extra?: Extra, tail = '', moved = false): Promise<void> {
  const s = l.rec
  const held = takeHeld(ctx, s, (m) => m.from === 'owner' && !(text && m.wait)) // owner words the server still holds go after the ones the CLI has
  const add = (t: string, blocks?: readonly MsgBlock[]): void => void ((l.over = false), l.input.push(userMsg(t, 'next', blocks, randomUUID()))) // untracked: the held ones' bubbles were unmuted by takeHeld, and the typed one is a plain row
  if (held) { handed(s, held.q); add(held.joined + held.tails, held.blocks.length ? held.blocks : undefined); s.lastBrief = held.joined } // takeHeld already said `sent`: the bubble is not queued any more, so this uuid is not tracked
  if (text) { handed(s, [heldOf(text, { from: 'owner' }, { blocks: [], refs: [], ...extra, tail })]); add(text + tail, extra?.blocks) }
  save(ctx, s)
  if (moved) return void (l.seq = (l.seq ?? 0) + 1) // nothing to abort: the next tool result carries them
  for (const a of pendingAsks.get(s) ?? []) if (a.approvalId) ctx.gate.skip(a.approvalId, 'You steered')
  l.seq = (l.seq ?? 0) + 1
  l.steered = true // the abort answers with a result that is not the end of the work (result())
  try { await l.query.interrupt() } catch { /* the process is going away: finish() handles it */ }
}

/**
 * The owner takes back one of their waiting messages (Edit, or Remove), named by the log position of its "(queued)" row. Race-safe: a message the server holds is removed in one synchronous step;
 * one already handed to the CLI is withdrawn from the CLI's own queue (`cancel_async_message`) and only counts as withdrawn when the CLI says it was still there. Anything else (taken into a turn
 * meanwhile, or the CLI refused) is 409 "Already sent", and the caller keeps the words.
 */
export async function withdrawQueued(ctx: Ctx, id: string, seq: number): Promise<CodeWithdrawn> {
  const s = need(ctx, id)
  const gone = (m: HeldMsg): CodeWithdrawn => { addEvent(ctx, id, { kind: 'queue', state: 'withdrawn', count: 1, of: seq }); return { text: m.text, ...(m.wait ? { hold: true as const } : {}), ...(m.refs?.length ? { attachments: m.refs } : {}) } }
  const held = s.held?.findIndex((m) => m.seq === seq && m.from === 'owner') ?? -1
  if (held >= 0) { const m = s.held!.splice(held, 1)[0]!; if (!s.held!.length) (delete s.held, delete s.queuePaused); save(ctx, s); return gone(m) }
  const buf = startBuf.get(id)
  const b = buf?.findIndex((m) => m.seq === seq && m.from === 'owner') ?? -1
  if (b >= 0) { const m = buf!.splice(b, 1)[0]!; keepStarting(ctx, id, buf); return gone(m) }
  const l = livesOf(ctx).get(id)
  const c = l?.inCli?.findIndex((m) => m.seq === seq) ?? -1
  if (!l || c < 0) throw new HttpError(409, 'Already sent: the session read that message')
  const entry = l.inCli![c]!
  const q = l.query as unknown as { cancelAsyncMessage?: (uuid: string) => Promise<boolean> }
  let cancelled = false
  try { cancelled = (await q.cancelAsyncMessage?.(entry.uuid)) === true } catch { /* the process is going away */ }
  const at = l.inCli!.indexOf(entry) // the CLI's echo may have taken it while we waited
  if (!cancelled || at < 0) throw new HttpError(409, 'Already sent: the session read that message')
  l.inCli!.splice(at, 1)
  mirrorCli(s, l.inCli); save(ctx, s)
  return gone({ ...entry.msg, text: entry.text })
}

/** The owner's "Send now" on held messages: delivered as a steer. A session whose process is gone keeps them (they go in when it resumes). */
export async function sendHeldNow(ctx: Ctx, id: string): Promise<{ sent: boolean }> {
  assertRunning(ctx)
  const s = need(ctx, id)
  if (s.queuePaused) return resumeQueue(ctx, id)
  const l = livesOf(ctx).get(id)
  if (!l) throw new HttpError(409, 'The session is not running. Held messages go in when it resumes.')
  const withCli = ((!!l.inCli?.length && !s.engine) || !!s.held?.some((m) => m.cmd && m.from === 'owner')) && (s.state === 'running' || s.state === 'waiting') // a held command goes the same way: the step is cut and the CLI runs it as the next turn
  if (!withCli && !s.held?.some((m) => m.from === 'owner')) return { sent: false }
  s.ownerInputAt = clock.now()
  const moved = !s.held?.some((m) => m.cmd) && canMove(l) && await moveAside(l.query, l.movable!)
  if (withCli || moved) { await sendNowQueued(ctx, l, undefined, undefined, '', moved); return { sent: true } }
  return { sent: s.state === 'idle' ? flushQueued(ctx, l) : deliverOwnerNow(ctx, l, true) }
}

/** Sessions whose closed process is being reopened to send the paused queue. */
const queueAsked = new Set<string>()
/** The owner's Resume on a paused queue: it goes out now when the session is idle, after the running turn otherwise. A closed session is reopened with the queue as its first message. */
export async function resumeQueue(ctx: Ctx, id: string): Promise<{ sent: boolean }> {
  assertRunning(ctx)
  const s = need(ctx, id)
  if (!s.queuePaused || startBuf.has(id)) return { sent: false }
  s.ownerInputAt = clock.now()
  const l = livesOf(ctx).get(id)
  if (l) {
    delete s.queuePaused
    save(ctx, s, true)
    if (s.state === 'idle') flushQueued(ctx, l)
    return { sent: true }
  }
  save(ctx, s, true)
  queueAsked.add(id)
  const r = await resume(ctx, id, undefined, undefined, undefined, { from: 'owner' })
  if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Resume again once memory is free.`)
  return { sent: true }
}

/**
 * A turn's end is published (the session reads idle, the Bot is told) only AFTER its `<n>-end` checkpoint exists. The checkpoint used to be taken from the idle event, a few hundred ms later, so a file the owner
 * saved the moment the session read idle was baked into the turn's end and Undo removed it (live round 2, 4 of 4 at 0 delay). Same-state calls and a session already idle go straight through.
 * A failed snapshot never holds the idle back: the status listener in checkpoint.ts tries again and warns once.
 */
function sealThen(ctx: Ctx, l: Live, then: () => void, skipped?: () => void): void {
  const s = l.rec
  if ((s.state !== 'running' && s.state !== 'waiting') || timing.sealMs < 0 || !canCheckpoint(ctx, s)) return then() // sealMs < 0: tests that do not look at checkpoints turn the seal off, so idle is immediate
  const turn = s.turnId, seq = l.seq
  let timer: NodeJS.Timeout | undefined
  const cap = new Promise<void>((r) => { timer = setTimeout(r, timing.sealMs); timer.unref?.() }) // a hung git call never holds idle (or an interrupt) for long
  void Promise.race([endTurn(s.cwd, s.id).catch(() => {}), cap]).then(() => {
    clearTimeout(timer)
    // Something happened while the snapshot ran: the session ended (a stop wrote `stopped`), a new turn began, or the owner steered the turn on. Idle would be wrong now.
    if ((s.state !== 'running' && s.state !== 'waiting') || s.turnId !== turn || l.seq !== seq) return skipped?.()
    then()
  })
}

/** First non-empty line of the last message, the worker row's one-line result. */
const oneLine = (t?: string): string => t?.split('\n').map((x) => x.trim()).find(Boolean)?.slice(0, 200) ?? 'Turn finished'

/** A turn ended cleanly (SDK result, Stop hook, or the watchdog saw it finish). An agent-run session is closed (Resume continues it); an owner-opened one stays live. */
function turnEnded(ctx: Ctx, l: Live, text?: string): void {
  const s = l.rec
  if (text?.trim()) (s.lastText = redactSecrets(text.slice(0, LAST)), lastFull.set(s.id, text))
  delete s.step
  delete l.toolSince
  l.retries = 0
  l.limitTries = 0; l.afterLimit = false; clearLimited(limitKey(s))
  endProblem(ctx, s) // a turn that ended cleanly closes a restart or a provider error
  l.idleAt = clock.now()
  armIdleCompact(ctx, l)
  delete l.bgWait; clearTimeout(l.bgTimer); l.bgTimer = undefined
  settleForeground(ctx, l)
  const bg = heldTasks(l).length
  if (bg) { // closing now would kill them and lose the CLI's follow-up turn on each notification; the session stays idle and live, and that turn's result ends it
    l.bgWait = true
    note(ctx, s, `Waiting on ${bg} background task${bg === 1 ? '' : 's'}`)
    return sealThen(ctx, l, () => { setState(ctx, s, 'idle'); flushQueued(ctx, l) })
  }
  if (originOf(s) === 'agent' && !ownerActive(s) && !s.error && !s.held?.length) { // an owner who is talking to it (input in the last 10 min) keeps it open between their messages
    finish(ctx, l, 'idle', undefined, oneLine(s.lastText), () => env.report(ctx, s, 'finished and was closed; code message continues it'))
    return shut(l)
  }
  sealThen(ctx, l, () => { setState(ctx, s, 'idle'); if (!flushQueued(ctx, l)) env.report(ctx, s, 'finished its turn') })
}

/** "Before the cache expires" compaction: a minute before the idle session's prompt cache lapses, a long one is compacted so the next message does not re-read it all. */
function armIdleCompact(ctx: Ctx, l: Live): void {
  clearTimeout(l.compactTimer)
  const s = l.rec
  if (ctx.settings.get().codeIdleCompaction !== 'before-expiry') return
  l.compactTimer = setTimeout(() => {
    l.compactTimer = undefined
    if (l.done || !compactBeforeExpiry({ mode: ctx.settings.get().codeIdleCompaction, engine: s.engine, tokens: s.context?.tokens, idle: s.state === 'idle' && s.live })) return
    sayLog(ctx, s, 'Compacting the long context before its cache expires')
    note(ctx, s, 'Compacting the context before its cache expires')
    void steer(ctx, s.id, '/compact', 'next').catch(() => undefined)
  }, Math.round(beforeExpiryMs(s.cacheTtlMs) * timing.retryScale))
  l.compactTimer.unref?.()
}

/** Running tasks the CLI itself holds in the background. A foreground subagent also sends task_started, and one that never gets its notification (aborted, interrupted) must not hold a session open. With no level yet, every running task counts. */
const heldTasks = (l: Live): CodeTask[] => runningTasks(l.rec).filter((t) => !l.bgLevel || l.bgLevel.has(t.id))
/** When a turn is over, so is what it waited for: a task outside the level whose main-thread call got its result, or one marked foreground, unless an agent still in the background is what waits for it. */
function settleForeground(ctx: Ctx, l: Live): void {
  const level = l.bgLevel ?? new Set(runningTasks(l.rec).filter((t) => !t.foreground).map((t) => t.id)) // no level yet (an older CLI, or a process just taken over): only what is marked foreground is known to be over
  const up = new Map((l.rec.tasks ?? []).map((t) => [t.id, t.parentId]))
  const behind = (id: string): boolean => { for (let p = up.get(id), n = 0; p && n < 20; p = up.get(p), n++) if (level.has(p)) return true; return false }
  if (settleTasks(ctx, l.rec, 'stopped', (t) => !level.has(t.id) && ((!!t.toolUseId && !!l.mainDone?.has(t.toolUseId)) || (!!t.foreground && !behind(t.id))))) save(ctx, l.rec)
}

/** The last background task ended while a finish waits on it. The CLI normally starts a follow-up turn at once (its assistant message ends the wait); if none comes, finish as a turn end would have. */
function bgDrained(ctx: Ctx, l: Live): void {
  const s = l.rec
  if (heldTasks(l).length || l.bgTimer || l.done) return
  l.bgTimer = setTimeout(() => {
    l.bgTimer = undefined
    if (l.done || !l.bgWait || s.state !== 'idle' || heldTasks(l).length) return
    turnEnded(ctx, l)
  }, timing.bgGraceMs)
  l.bgTimer.unref?.()
}

async function pump(ctx: Ctx, l: Live): Promise<void> {
  let err: string, fatal = false
  try {
    for await (const m of l.query) {
      try { handle(ctx, l, m) } catch (e) { log.error('claude-code', '[claude-code] message failed:', { extra: errMsg(e) }) }
      const mid = (m as { uuid?: unknown }).uuid
      if (typeof mid === 'string' && m.type !== 'stream_event') l.remoteOf?.()?.consumed(mid) // its events are stored: a restarted server resumes the output after this line
    }
    err = `The ${engineLabel(l.rec)} process ended unexpectedly`
  } catch (e) { err = cliError(e); fatal = !!(e as { fatal?: boolean } | null)?.fatal } // an engine marks a deliberate stop fatal: never restarted
  const ex = errorExcerpt(l.rec.stderrTail) // the last error-like line, not the raw dump
  if (ex && !err.includes(ex)) err = `${err}\n${ex}`
  err = redactSecrets(ctx.vault?.scrubAll?.(err) ?? err)
  if (!l.done && pinLost(ctx, l, `${err}\n${l.rec.stderrTail ?? ''}`)) return
  if (!l.done && freshOnLost(ctx, l, `${err}\n${l.rec.stderrTail ?? ''}`)) return
  if (!l.done && !fatal && recoverLive(ctx, l, err)) return
  finish(ctx, l, 'failed', err)
}

/** The engine cannot resume the conversation: the same Tabs session starts a new one, opened with the words that were on their way and this session's history. */
function freshOnLost(ctx: Ctx, l: Live, err: string): boolean {
  const s = l.rec
  if (!l.resumed || l.ready || l.pty || !resumeGone(err) || ctx.settings.get().halted) return false
  const start = l.start, words = s.lastBrief || start?.first || CONTINUE_AFTER_CRASH
  const { digest, note: said } = forgetProvider(ctx, s)
  l.done = true
  if (livesOf(ctx).get(s.id) === l) livesOf(ctx).delete(s.id)
  dropInCli(ctx, l, false)
  shut(l)
  delete s.error
  note(ctx, s, said)
  const extra: Extra = { blocks: [], refs: [], ...start?.extra, tail: `${start?.extra?.tail ?? ''}\n\n${digest}` }
  try { spawn(ctx, s, words, start?.addDirs, null, extra) } catch (e) { l.done = false; finish(ctx, l, 'failed', errMsg(e)) }
  return true
}

/**
 * The process died or its stream ended mid-turn (not a stop, an interrupt or Stop all): start it again from the stored session id with a short "continue" message.
 * A transient provider error waits out its backoff first (MAX_RETRIES tries); any other end is a crash, capped at 3 restarts in 5 minutes (recover.ts). Each restart is audited. False = fail as before.
 * A computer that is offline is not a crash: the session waits for it (waitForMachine) and the restart budget is never touched.
 */
function recoverLive(ctx: Ctx, l: Live, err: string): boolean {
  const s = l.rec
  if (l.pty || l.interrupted || err.startsWith(CLI_MISSING) || (s.state !== 'running' && s.state !== 'waiting') || ctx.settings.get().halted) return false
  if (awayMachine(ctx, s, err) && (s.sdkSessionId || l.start)) return waitForMachine(ctx, l)
  if (!s.sdkSessionId) return false
  const transient = isTransient(err)
  const tries = l.retries ?? 0
  const n = transient ? (tries < MAX_RETRIES ? tries + 1 : undefined) : allowRestart(s.id, clock.now())
  if (!n) { setNotice(ctx, s, { kind: transient ? 'failed' : 'crashed', text: transient ? `Provider kept failing after ${MAX_RETRIES} tries` : 'Crashed 3 times in 5 minutes; not restarting again' }); return false }
  const delay = transient ? backoffMs(tries) : 0
  const why = err.split('\n').slice(-1)[0]!.slice(0, 200)
  setNotice(ctx, s, transient ? { kind: 'info', text: `Provider error: retrying${delay ? ` in ${delay / 1000}s` : ''} (${n}/${MAX_RETRIES})` } : { kind: 'restarting', text: `Restarting (${n}/${MAX_RESTARTS})` })
  ctx.audit.log('claude_code_restart', s.agentId, { sessionId: s.id, attempt: n, transient, reason: why })
  clearTimeout(l.steerEnd); l.steerEnd = undefined
  clearTimeout(l.healthyTimer)
  dropInCli(ctx, l, false) // the CLI's queue died with the process: the tab offers to send each message again
  denyWaiting(ctx, s)
  shut(l)
  const go = (): void => restartLive(ctx, l, transient ? n : 0)
  if (!delay) go()
  else {
    s.step = `Retrying in ${delay / 1000}s`
    save(ctx, s, true)
    l.respawn = go
    l.retryTimer = setTimeout(go, Math.round(delay * timing.retryScale))
    l.retryTimer.unref?.()
  }
  return true
}

/** The rewind point is gone: drop it and start a fresh conversation that carries the written history up to that point, then the same message. */
function pinLost(ctx: Ctx, l: Live, err: string): boolean {
  const s = l.rec, p = l.pinned
  if (!p || l.done || !PIN_LOST.test(err) || ctx.settings.get().halted) return false
  const history = snapshotContext(s.title, s.prompt, keptHistory(events(ctx, s.id, 0, 5000)), 'the written history of this session up to the point it was rewound to')
  dropInCli(ctx, l, false)
  denyWaiting(ctx, s)
  clearTimeout(l.steerEnd); clearTimeout(l.healthyTimer)
  shut(l)
  l.done = true
  if (livesOf(ctx).get(s.id) === l) livesOf(ctx).delete(s.id)
  const bash = s.bashCtx
  forgetConversation(s)
  if (bash) s.bashCtx = bash
  note(ctx, s, 'Claude Code no longer has the point you rewound to, so this continues from the written history.')
  try {
    spawn(ctx, s, p.first, p.addDirs, p.by, { blocks: [], refs: [], ...p.extra, tail: `${p.extra?.tail ?? ''}\n\n${history}` })
  } catch (e) { l.done = false; finish(ctx, l, 'failed', errMsg(e)) }
  return true
}

/** The computer this remote session runs on, when it is the machine (not the process) that is gone: the error says so, or the bridge does. */
function awayMachine(ctx: Ctx, s: Rec, err: string): string | undefined {
  if (!s.remote || !s.machineId) return undefined
  if (isMachineOfflineText(err) || !ctx.bridge.isOnline(s.machineId)) return machineLabel(ctx, s.machineId)
  return undefined
}

/**
 * The computer is offline: hold the session as `waiting` (the status line says so; no restart is counted, no row, no failure) and carry on a short settle time after it says hello again.
 * Messages sent meanwhile are held for the new process; Stop ends the wait; after `offlineMaxMs` it fails once. False = it waited too long (the caller fails the session).
 */
function waitForMachine(ctx: Ctx, l: Live): boolean {
  const s = l.rec
  const mid = s.machineId!
  const label = machineLabel(ctx, mid)
  const since = s.notice?.kind === 'offline' ? s.notice.at : clock.now() // one outage, however many respawns fail in it
  const left = timing.offlineMaxMs - (clock.now() - since)
  if (left <= 0) return false
  clearTimeout(l.steerEnd); l.steerEnd = undefined
  clearTimeout(l.healthyTimer); clearTimeout(l.retryTimer); l.unwait?.(); l.unwait = undefined
  dropInCli(ctx, l, false)
  denyWaiting(ctx, s)
  shut(l)
  setNotice(ctx, s, { kind: 'offline', text: `Waiting for ${label} to come online`, machine: label })
  s.step = `Waiting for ${label} to come back`
  setState(ctx, s, 'waiting')
  const go = (): void => { l.unwait?.(); l.unwait = undefined; clearTimeout(l.retryTimer); restartLive(ctx, l, 0) }
  l.respawn = go
  const settle = (): void => { clearTimeout(l.retryTimer); l.retryTimer = setTimeout(go, timing.offlineSettleMs); l.retryTimer.unref?.() }
  if (ctx.bridge.isOnline(mid)) settle() // it is up already (a timeout, or it came back while we failed): try again after the settle time
  else {
    l.retryTimer = setTimeout(() => { l.unwait?.(); l.unwait = undefined; l.respawn = undefined; l.retryTimer = undefined; finish(ctx, l, 'failed', `${label} stayed offline`) }, left)
    l.retryTimer.unref?.()
    l.unwait = ctx.bridge.onOnline(mid, () => { l.unwait = undefined; forgetRestarts(s.id); outageOver(ctx, s); settle() })
  }
  return true
}

/** Start the process again from the stored session id (or, if it never answered, with the start it was given). The same gates as a normal resume. */
function restartLive(ctx: Ctx, l: Live, retries: number): void {
  const s = l.rec
  l.respawn = undefined; l.retryTimer = undefined
  if (l.done) return // stopped while it waited
  if (s.remote && s.machineId && !ctx.bridge.isOnline(s.machineId)) { if (!waitForMachine(ctx, l)) finish(ctx, l, 'failed', `${machineLabel(ctx, s.machineId)} stayed offline`); return } // gone again: wait, no budget used
  l.done = true
  if (livesOf(ctx).get(s.id) === l) livesOf(ctx).delete(s.id)
  const first = !l.ready && !(l.start?.extra?.goal && goalDelivered(s, l.start.extra.goal.id)) ? l.start : undefined // it never answered: the computer was away, so the start itself was never seen
  try {
    // the same gates as a normal resume: plugin on, not halted, a free slot, memory, one worker per folder
    assertRunning(ctx)
    if (admit(ctx, false)) throw new HttpError(409, 'Not enough free memory to restart; resume it yourself')
    const why = resumeProblem(ctx, s)
    if (why) throw new HttpError(409, `Not restarted: ${why}.`)
    const lost = !first && giveBack(s) ? lostWords(s) : [] // sent just before it died: it never saw them
    if (!first) noteCut(ctx, s, 'crash', true)
    spawn(ctx, s, first?.first ?? withLost(ctx, s, CONTINUE_AFTER_CRASH, lost), first?.addDirs, first ? first.by : null, first?.extra ?? lostExtra(ctx, s, lost))
    if (lost.length && livesOf(ctx).get(s.id)) { resent(s, lost); save(ctx, s) }
  } catch (e) { l.done = false; return finish(ctx, l, 'failed', errMsg(e)) } // a refused restart ends like any other end: task row, MCP host, Bot report
  const nl = livesOf(ctx).get(s.id)
  if (!nl) { l.done = false; return finish(ctx, l, 'failed', s.error) } // spawn refused it itself (folder, engine): failNow ended the record but not the rest
  nl.retries = retries
  // A process that stays up for a while is healthy: the next crash starts a fresh count, and the problem is over.
  nl.healthyTimer = setTimeout(() => { if (nl.done || !nl.ready) return; forgetRestarts(s.id); endProblem(ctx, s); save(ctx, s, true) }, timing.healthyMs)
  nl.healthyTimer.unref?.()
}

/** A turn ended in a transient provider error: after the backoff, ask the same live session to carry on. False once the tries are used up. */
function retryInPlace(ctx: Ctx, l: Live, err: string): boolean {
  const s = l.rec
  const tries = l.retries ?? 0
  if (l.done || l.pty || tries >= MAX_RETRIES) return false
  l.retries = tries + 1
  const delay = backoffMs(tries)
  setNotice(ctx, s, { kind: 'info', text: `Provider error: retrying in ${delay / 1000}s (${tries + 1}/${MAX_RETRIES})` })
  sayLog(ctx, s, `Provider error: ${err.split('\n')[0]!.slice(0, 200)}`)
  s.step = `Retrying in ${delay / 1000}s`
  save(ctx, s, true)
  l.retryTimer = setTimeout(() => {
    l.retryTimer = undefined
    if (l.done || ctx.settings.get().halted) return
    s.step = 'Thinking'
    l.activeAt = clock.now()
    l.over = false
    l.input.push(userMsg(CONTINUE_AFTER_PAUSE))
    save(ctx, s, true)
  }, Math.round(delay * timing.retryScale))
  l.retryTimer.unref?.()
  return true
}

/** The turn hit a usage or rate limit that says when it lifts: hold the live session as `waiting` and send it on at that time. The owner stopping or messaging it cancels the wait. */
function pauseUntilReset(ctx: Ctx, l: Live, at: number, snooze = false): void {
  const s = l.rec
  const when = limitWhen(at)
  s.limitWait = { at, ...(snooze ? { snooze: true as const } : {}) }
  clearTimeout(l.steerEnd); l.steerEnd = undefined
  delete s.error; delete s.waiting; delete l.base
  l.snoozed = snooze
  setNotice(ctx, s, { kind: 'info', text: snooze ? `Usage limit reached. Snoozed until ${when}` : `Usage limit reached. Resumes at ${when}` })
  note(ctx, s, `Usage limit reached. ${snooze ? 'Snoozed until' : 'Retry after'} ${when}`) // the timeline's lifecycle row (Resume now while it waits)
  ctx.audit.log('claude_code_limit_wait', s.agentId, { sessionId: s.id, resumeAt: at })
  s.step = limitStep(at, snooze)
  l.liftLimit = (early) => {
    clearTimeout(l.limitTimer)
    l.limitTimer = undefined
    l.liftLimit = undefined
    if (l.done || l.interrupted || ctx.settings.get().halted) return // stopped, or Stop all, while it waited
    clearNotice(s)
    delete s.limitWait
    l.snoozed = false
    l.afterLimit = true
    sayLog(ctx, s, early && clock.now() < at ? 'Resumed by the owner before the limit lifted' : early ? 'Resumed by the owner' : 'Usage limit lifted: continuing')
    s.step = 'Thinking'
    l.activeAt = clock.now()
    l.seq = (l.seq ?? 0) + 1
    setState(ctx, s, 'running')
    l.over = false
    l.input.push(userMsg(CONTINUE_AFTER_PAUSE))
  }
  l.limitTimer = setTimeout(() => {
    if (!l.snoozed) return l.liftLimit?.(false)
    clearLimited(limitKey(s))
    if (s.limitWait) s.limitWait.lifted = true
    setNotice(ctx, s, { kind: 'info', text: LIFTED })
    s.step = 'Limit lifted'
    save(ctx, s, true)
    l.limitTimer = setTimeout(() => undefined, 7 * 86_400_000) // still held: Resume now or a message ends it
    l.limitTimer.unref?.()
  }, Math.round((at - clock.now()) * timing.retryScale))
  l.limitTimer.unref?.()
  setState(ctx, s, 'waiting')
}

/** Deny the pending approval (so no card or inbox item stays pending), then clear it. */
function denyWaiting(ctx: Ctx, s: Rec): void {
  if (s.waiting?.approvalId) ctx.gate.cancel(s.waiting.approvalId, 'The session ended or restarted')
  delete s.waiting
}

/** The one place a live session ends. Idempotent: stop, idle close and the generator ending may all arrive. */
function finish(ctx: Ctx, l: Live, state: 'stopped' | 'idle' | 'failed', error?: string, summary?: string, after?: () => void): void {
  const sealing = sealingOf(ctx)
  if (l.done && !(sealing.get(l.rec.id) === l && state === 'stopped')) return // only a stop replaces an idle that is waiting for its checkpoint (the closing process's own `failed` does not)
  sealing.delete(l.rec.id)
  l.done = true
  const s = l.rec
  const cutTurn = !!s.sdkSessionId && l.ready === true && (s.state === 'running' || s.state === 'waiting')
  if (livesOf(ctx).get(s.id) === l) livesOf(ctx).delete(s.id)
  s.live = false
  delete s.pid
  delete s.remoteRun // its process is over: nothing for a restart to take over
  delete s.limitWait
  s.endedAt = clock.now()
  if (state === 'failed') noteCut(ctx, s, 'crash', cutTurn)
  settleTasks(ctx, s, 'stopped') // background agents and commands die with their process
  l.unwatch?.()
  closeBrowserMcp(ctx, s.id)
  cancelElicits(s.id)
  if (s.elicit) delete s.elicit
  if (l.partial !== undefined) { delete l.partial; codeBus.emit('partial', s.id, null) }
  clearTimeout(l.steerEnd); clearTimeout(l.bgTimer); l.bgWait = false
  clearTimeout(l.retryTimer); clearTimeout(l.limitTimer); clearTimeout(l.compactTimer); clearTimeout(l.healthyTimer); l.respawn = undefined; l.unwait?.(); l.unwait = undefined
  if (state === 'stopped') (delete s.error, forgetRestarts(s.id))
  if (state !== 'failed') endProblem(ctx, s) // a stop or a clean end closes the problem (a failure keeps its own line) // a stale trust-prompt or start error does not describe a session the owner stopped
  denyWaiting(ctx, s)
  delete s.step
  dropHeld(ctx, s, l.ownerStop === true, l)
  if (state === 'failed') giveBack(s) // the engine never answered them: they wait for Resume
  else delete s.unread
  if (state === 'failed' && error) {
    if (s.error !== error && s.notice?.kind !== 'crashed') setNotice(ctx, s, { kind: 'failed', text: `Failed: ${error.split('\n')[0]!.slice(0, 200)}` }) // failNow already said it; a crash cap already says why
    s.error = error
  }
  const publish = (): void => {
    setState(ctx, s, state)
    try { ctx.tasks.finishHandle(`claude-code:${s.id}`, state === 'failed' ? 'failed' : state === 'stopped' ? 'cancelled' : 'done', error ?? summary, false) } catch { /* not registered */ }
    if (state === 'failed') env.report(ctx, s, `failed: ${error ?? 'unknown error'}`)
    try { tick(ctx) } catch { /* ctx closed */ }
    after?.()
  }
  // ponytail: only a clean turn end waits for its checkpoint. A stop or a failure publishes at once (a discard may follow); their end checkpoint still comes from the status listener, so the same race stays open there.
  if (state === 'idle') {
    sealing.set(s.id, l)
    const mine = (): boolean => sealing.get(s.id) === l && sealing.delete(s.id)
    sealThen(ctx, l, () => { if (mine()) publish() }, mine)
  } else publish()
}
/** The session ended with messages still held. They are not lost silently: a note names them and the tab marks each owner message "not delivered" with a way to send it again (after the owner's own Stop it does not offer that: Stop is the owner's choice). */
function dropInCli(ctx: Ctx, l: Live, stopped: boolean): void {
  const left = l.inCli?.splice(0) ?? [] // handed to the CLI and never taken into a turn: the bubble offers to send it again
  mirrorCli(l.rec, l.inCli)
  const n = left.length
  if (n) sayLog(ctx, l.rec, droppedNote(left)) // the bubbles say "not delivered" themselves
  if (n) addEvent(ctx, l.rec.id, { kind: 'queue', state: 'dropped', count: n, ...(stopped ? { stopped: true as const } : {}) })
}
function dropHeld(ctx: Ctx, s: Rec, stopped: boolean, l?: Live): void {
  if (l) dropInCli(ctx, l, stopped)
  if (s.queuePaused) return // the owner has not decided yet: kept for Resume
  const left = s.held?.splice(0) ?? []
  delete s.held
  if (!left.length) return
  const goals = left.filter((m) => m.goal)
  if (goals.length) { const last = goals[goals.length - 1]!.goal!; if (last.text !== null && s.goal?.text === last.text) delete s.goal } // a goal change the engine never read is not the session's goal
  sayLog(ctx, s, droppedNote(left))
  const owners = left.filter((m) => m.from === 'owner').length
  if (owners) addEvent(ctx, s.id, { kind: 'queue', state: 'dropped', count: owners, ...(stopped ? { stopped: true as const } : {}) })
}
/** Which held messages died with the session, by their first words (the owner can send them again). */
export function droppedNote(q: { text: string }[]): string {
  const cut = (t: string) => { const one = t.replace(/\s+/g, ' ').trim(); return `"${one.length > 40 ? `${one.slice(0, 39)}…` : one}"` }
  return `${q.length} queued message${q.length === 1 ? '' : 's'} not delivered: the session ended first (${q.slice(0, 3).map((m) => cut(m.text)).join(', ')}${q.length > 3 ? `, and ${q.length - 3} more` : ''})`
}

function shut(l: Live): void {
  l.input.close()
  l.abort.abort()
  try { l.query.close?.() } catch { /* already closed */ }
}

// ---- admission ----
/** Below this free-memory percentage a start needs the owner's explicit confirmation. */
export const LOW_MEMORY_PCT = 20
const OFF = `Claude Code is off. Turn it on from ${SETTINGS_PATHS.connections}`
/** E17: denied at every settings level, so a repo's own allow rules or hooks cannot re-allow them. */
export const DENY_RULES = ['Bash(git push --force*)', 'Bash(git push -f*)', 'Bash(git push * --force*)', 'Bash(git reset --hard*)', 'Bash(sendmail*)', 'Bash(msmtp*)', 'Bash(swaks*)', 'Bash(stripe*)']
export const TAINTED_ISOLATED = 'This session read untrusted content, so it runs without your Claude Code settings, hooks and MCP servers'
export const REPO_RULES_WARNING = 'This repo ships its own Claude Code allow rules/hooks'
/** True when `.claude/settings(.local).json` in dir carries permissions.allow or hooks (settingSources loads them). */
export function repoShipsRules(dir: string): boolean {
  return ['settings.json', 'settings.local.json'].some((f) => {
    try {
      const j = JSON.parse(readPlain(path.join(dir, '.claude', f), 4_000_000)) as { permissions?: { allow?: unknown[] }; hooks?: unknown }
      return !!j.permissions?.allow?.length || !!j.hooks
    } catch { return false }
  })
}
/** Throws when the plugin is off; otherwise the free-memory percentage if a start must be confirmed first. */
export function admit(ctx: Ctx, confirm?: boolean): CodeNeedsConfirm | undefined {
  if (ctx.plugins.isOff('claude-code')) throw new HttpError(404, OFF)
  const level = mem.level()
  if (level < LOW_MEMORY_PCT && !confirm) return { needsConfirmation: true, freeMemoryPct: Math.round(level) }
}

/** Why the last start of a session failed before anything ran (its folder, account or CLI is gone), by session. No task hears about such an end, so whoever waits for the session asks for it (continue.ts). */
const startErrors = new Map<string, string>()
/** Tabs' own words, so never what the session said; undefined when it is not what the session failed on last. */
export const startError = (s: Rec): string | undefined => (s.state === 'failed' && s.error && startErrors.get(s.id) === s.error ? s.error : undefined)

function failNow(ctx: Ctx, s: Rec, msg: string): void {
  startErrors.set(s.id, msg)
  s.live = false
  s.error = msg
  s.endedAt = clock.now()
  setNotice(ctx, s, { kind: 'failed', text: `Failed: ${msg.split('\n')[0]!.slice(0, 200)}` })
  setState(ctx, s, 'failed')
}

/** What rides the owner's next message without showing in their row: carried-in history, then bash-mode output. */
const ridersOf = (s: Rec): string => [s.nextCtx, ...(s.bashCtx ?? [])].filter(Boolean).map((x) => `\n\n${x}`).join('')
const takeRiders = (s: Rec): string => { const t = ridersOf(s) + (s.cutOff ? `\n\n${cutNote(s.cutOff)}` : ''); delete s.bashCtx; delete s.nextCtx; delete s.cutOff; return t }

/** Why a start that had to wait (for its folder, the browser host, a secret) may not go ahead: Stop all, a Stop on the session, or the session is gone. Asked right before the process starts. */
function endedMeanwhile(ctx: Ctx, s: Rec): string | undefined {
  if (ctx.settings.get().halted) return HALTED
  const cur = sessions(ctx).get(s.id)
  if (!cur || (cur.archivedAt && !s.archivedAt) || (cur.discardedAt && !s.discardedAt)) return 'That session is gone'
  const stoppable = s.state === 'queued' || !!s.limitWait || !!s.sleepingAt // with no process, stop() marks only these; on any other, `stopped` is a late write of the process before
  return cur.stopAsked || (stoppable && cur.state === 'stopped') ? 'The session was stopped before it started' : undefined
}
/** Starts that wait for the password manager, by session (the value tells one wait from the next). */
const readingSecret = new Map<string, object>()
/**
 * A start that needs a secret read first, which can take a while. It stays a start until then (startBuf): words sent meanwhile are held behind it, a second start is refused,
 * and a Stop or Stop all pressed meanwhile ends it. The owner's words of a start that did not happen wait for Resume.
 */
async function startAfter(ctx: Ctx, s: Rec, read: Promise<unknown>, go: () => void, first: string, by?: By, extra?: Extra): Promise<void> {
  const mine = {}
  readingSecret.set(s.id, mine)
  if (!startBuf.has(s.id)) startBuf.set(s.id, [])
  try {
    let no: string | undefined
    try { await read; no = endedMeanwhile(ctx, s); if (!no) go() } catch (e) { failNow(ctx, s, errMsg(e)) }
    if (livesOf(ctx).has(s.id) || readingSecret.get(s.id) !== mine) return // it runs, or it waits for the next secret
    const cur = sessions(ctx).get(s.id)
    if (no) closeBrowserMcp(ctx, s.id)
    if (no && cur) { sayLog(ctx, cur, `Not started: ${no}`); if (cur.state === 'queued') failNow(ctx, cur, no) } // a new session never stays queued behind a start that is over
    if (cur && !by?.quiet) keepRefused(ctx, cur, first, by, extra)
  } catch { /* the server is closing */ } finally {
    if (readingSecret.get(s.id) === mine) { readingSecret.delete(s.id); try { drainStart(ctx, s.id) } catch { /* same */ } }
  }
}

/** Every start and resume ends here. Throws before touching the SDK or the record's state.
 *  `by`: who sent `first` (the row the tab shows). undefined = the session's origin (a start); null = no row (the card's Resume re-sends the stored brief). */
function spawn(ctx: Ctx, s: Rec, first: string, addDirs?: string[], by?: By | null, extra?: Extra, taken?: RemoteProcess): void {
  const c = config(ctx)
  const eng = engineFor(s)
  const again = (read: Promise<unknown>): void => void startAfter(ctx, s, read, () => spawn(ctx, s, first, addDirs, by, extra, taken), first, by ?? undefined, extra)
  if (s.engine && s.engine !== 'claude-code' && !eng) return failNow(ctx, s, knownEngine(s.engine) ? `The ${engineLabel(s)} engine is not available` : `The ${engineLabel(s)} engine was removed, so this session is read-only. Start a new one on Claude Code or Codex.`)
  const remote = !!s.remote // runs on another computer: its folder and its `claude` are there, not here
  if (!remote && !fs.existsSync(s.cwd)) return failNow(ctx, s, `Folder not found: ${s.cwd}`)
  try { eng?.admit(ctx, { remote }) } catch (e) { return failNow(ctx, s, errMsg(e)) }
  let sdkEnv: Record<string, string | undefined>
  // Background tasks stay on for every session: a turn end waits for them (turnEnded). A server started inside a Claude Code session may carry the switch in its env, so it is dropped here.
  try { sdkEnv = remote ? {} : eng ? { ...childEnv(), TABS_SESSION: s.id, TABS_CC_SESSION: s.id, ...portEnv(ctx, s) } : { ...buildEnv(ctx, c.auth), ...(s.cc?.env ?? {}), TABS_SESSION: s.id, TABS_CC_SESSION: s.id, ...portEnv(ctx, s) } } catch (e) { return failNow(ctx, s, errMsg(e)) }
  // The session's engine account: built from the record only. A removed account fails the start (never another account).
  try { const pe = remote ? undefined : profileEnv(ctx, s); if (pe && !eng) Object.assign(sdkEnv, pe) } catch (e) { return failNow(ctx, s, errMsg(e)) }
  let launch: Launch = { env: {}, args: [] } // the owner's environment, arguments and CLI path for this engine and account (enginelaunch.ts)
  try { if (!remote) { launch = launchOf(ctx, s); Object.assign(sdkEnv, launch.env) } } catch (e) {
    if (e instanceof RefsNeeded) return again(warmLaunch(ctx, s)) // a secret-provider reference: read it, then start again
    return failNow(ctx, s, errMsg(e))
  }
  // A worker never holds a GitHub token: its Bash can print it, and the model's history would keep it. The repo's chosen gh login (ghacct.ts) acts only inside the server's own gated calls (code_pr, the Pulls page).
  for (const k of Object.keys(sdkEnv)) if (/^(GH|GITHUB)_(ENTERPRISE_)?TOKEN$/i.test(k)) delete sdkEnv[k]
  if (!remote && !(eng && s.engine !== 'codex') && codeMcpRefsCold(ctx)) return again(warmCodeMcpRefs(ctx)) // a shared MCP server's secret-provider reference: read it, then start again
  let cli: string | undefined
  if (!eng && !remote) try { cli = launch.bin ?? env.resolveCli(c.cliPath) } catch (e) { return failNow(ctx, s, errMsg(e)) }
  const goal = extra?.goal && !goalDelivered(s, extra.goal.id) ? extra.goal : undefined // a goal change that woke a closed session: the engine's own command as the first message, claimed once the process answers (init)
  const slashFirst = !!goal || by?.from === 'owner' && !extra && !taken && (isCodexCompact(s, first) || !eng && routeSlash(first, knownCommands(s), false) === 'run') // an owner's command wakes the session whole: no note, goal line, hint or contract in front of it
  let ahead = by?.from === 'owner' && !taken && !goal && !slashFirst && s.queuePaused ? takeHeld(ctx, s, undefined, false, true) : undefined // peeked: taken only once the process has it
  if (ahead?.q[0]?.goal || (ahead?.q[0]?.cmd && first)) ahead = undefined
  const said = [ahead?.joined, by?.from === 'bot' ? fromLine(ctx, by, first) : first].filter(Boolean).join('\n\n')
  let text = taken ? '' : beginTurn(ctx, s, said, slashFirst || !!(ahead?.q[0]?.cmd && !eng)) // a taken-over process is mid-work already: no turn begins; a Bot's or outside agent's resume message carries its sender (the brief at create passes no `by`)
  const brief = taken ? undefined : briefFor(s, eng) // undefined for an owner-started session: plain Claude Code, nothing added
  const withContract = !!brief?.contract
  if (brief?.contract && !slashFirst) text = `${text}\n\n${brief.contract}` // once, on a new session: the brief the Bot wrote stays as lastBrief
  const rides = !!s.nextCtx && by?.from === 'owner' && !slashFirst && !taken // a session opened idle with carried history: the owner's first message wakes it through here, not steer
  if (rides) text += ridersOf(s)
  const tellCut = !!s.cutOff && !slashFirst && !taken // a command goes whole: what was cut waits for the next words
  if (tellCut) text += `\n\n${cutNote(s.cutOff!)}`
  s.stderrTail = ''
  if (remote && !s.startedAt) note(ctx, s, `Running on ${machineLabel(ctx, s.machineId)}, in that folder directly: no worktree, diff or branch tracking here yet.`)
  if (!eng && !remote && repoShipsRules(s.cwd)) note(ctx, s, REPO_RULES_WARNING)
  if (!eng && originOf(s) === 'user' && s.tainted) note(ctx, s, TAINTED_ISOLATED)
  if (s.bypassPermissions) { // the owner's switch, the engine and the taint are checked at every start: a resume after the switch went off runs Normal, and says so
    const why = bypassProblem(ctx, s)
    if (why) { delete s.bypassPermissions; note(ctx, s, `Running in Normal mode, not bypass-permissions: ${why}`); auditMode(ctx, s, 'default', 'system', why) }
  }
  const model = !eng && s.model === 'default' ? sessionDefault(ctx, s, launch.env) ?? 'default' : s.model ?? (eng ? undefined : claudeCodingModel(ctx, s) ?? c.model) // an engine session's model is the engine's to resolve (start, Bot coding model, Bot model, else its own default)
  const interactive = !eng && !extra && c.interactive === true && c.auth === 'cli' && !remote && !ccForcesSdk(s.cc) ? spawnInteractive(ctx, s, text, sdkEnv, cli, model, addDirs) : undefined // apiKey would put the key in the process list
  let l = interactive
  if (!l) {
    const abort = new AbortController()
    const input = new PushQueue<SDKUserMessage>()
    if (!taken) { const m = userMsg((s.sdkSessionId || !brief || slashFirst ? text : `<boathouse>${brief.hint}</boathouse>\n\n${text}`) + (ahead?.tails ?? '') + (extra?.tail ?? ''), undefined, ahead?.blocks.length ? [...ahead.blocks, ...(extra?.blocks ?? [])] : extra?.blocks); input.push(goal ? markGoal(m, goal.text) : m) } // new session only: no systemPrompt option, so the hint rides the first message
    const off = agentOff(ctx)
    const owned = !eng && !remote && originOf(s) === 'user' ? applyProjectMcp(ctx, s, Object.fromEntries(Object.entries({ ...plainClaude(s, sdkEnv.CLAUDE_CONFIG_DIR).mcpServers, ...(s.cc?.mcpConfig ? mcpServersOf(s.cc.mcpConfig) : {}) }).filter(([n]) => !off.has(n)))) : undefined // the session's own MCP config (owner-only option) rides the same 0600 file; an agent server the owner switched off stays out
    const shared0 = remote || (eng && s.engine !== 'codex') ? { servers: {}, deny: [] } : forSession(ctx, { id: s.id, ...(s.repoId ? { repoId: s.repoId } : {}), trusted: originOf(s) === 'user' && !s.tainted }, (t) => note(ctx, s, t))
    const shared = { ...shared0, servers: applyProjectMcp(ctx, s, shared0.servers) ?? shared0.servers } // a project's switched-off servers go from the shared ones too // the servers the owner approved in Settings > Connections (Claude Code and Codex; off unless sharing is on)
    const servers = remote ? remoteServers(ctx, s.id) : { ...owned, ...shared.servers, ...sdkServers(ctx, s.id).mcpServers } // MCP servers and the browser host live on this server: another computer's claude cannot reach them // the owner's user-level servers (untainted owner sessions only), the shared ones, plus this session's own browser host
    const mcpFile = !eng && (owned && Object.keys(owned).length || Object.keys(shared.servers).length) ? writeSdkMcpConfig(ctx, s.id, servers) : undefined // their env/headers may hold API keys: a 0600 file, not argv
    const options: Options = {
      cwd: sdkCwd(s), ...(addDirs?.length ? { additionalDirectories: addDirs } : {}), ...(s.sdkSessionId ? { resume: s.sdkSessionId, ...(s.forkOnResume ? { forkSession: true } : {}), ...resumeAtOptions(s) } : {}), ...(model ? { model } : {}), ...(s.effort ? { effort: s.effort } : {}),
      permissionMode: 'default', disallowedTools: denyRules(ctx, s), canUseTool: canUseToolFor(ctx, s), includePartialMessages: !eng, ...(!eng ? { includeHookEvents: true, onElicitation: elicitFor(ctx, s) } : {}),
      abortController: abort, stderr: (d: string) => { s.stderrTail = tailOf((s.stderrTail ?? '') + d, STDERR_KEEP); termAppend(ctx, s.id, d) },
      ...(remote ? remoteClaude(ctx, s) : eng ? isolation(useGlobalSetup(ctx)) : originOf(s) === 'user' ? plainClaude(s, sdkEnv.CLAUDE_CONFIG_DIR) : isolation(useGlobalSetup(ctx))), ...(mcpFile || !eng ? { extraArgs: { ...(mcpFile ? { 'mcp-config': mcpFile } : {}), ...(eng ? {} : { 'replay-user-messages': null }) } } : {}), ...(!mcpFile && Object.keys(servers).length ? { mcpServers: servers } : {}), env: remote ? sdkEnv : { ...sdkEnv, ...bmEnv(ctx, s.id) }, ...(cli ? { pathToClaudeCodeExecutable: cli } : {}),
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(ctx, { ...remoteHooks(ctx, s), ...(taken ? { taken } : {}), onSpawn: (p) => { holder.p = p; if (!taken) trackRemote(ctx, s, p) } }) } : {}),
    }
    if (!eng && !remote) Object.assign(options, sdkCcOptions(s.cc, options, { debugFile: path.join(ctx.cfg.dataRoot, 'jobs', `claude-${s.id}.debug.log`), first: !s.sdkSessionId }))
    if (!eng && s.origin === 'user' && ctx.settings.get().codeSuggestPrompt) options.promptSuggestions = true
    if (!eng && shared.deny.length) options.disallowedTools = [...(options.disallowedTools ?? []), ...shared.deny] // this thread's skill switches
    if (mcpFile) delete options.mcpServers // plainClaude carried the owner's servers (with their secrets): only the file reaches the CLI
    if (s.bypassPermissions) Object.assign(options, { permissionMode: BYPASS, allowDangerouslySkipPermissions: true, hooks: { ...options.hooks, ...bypassHooks(ctx, s) } }) // after sdkCcOptions: the session's own mode option cannot undo it; disallowedTools (Tabs's deny list) still holds in bypass
    if (options.fallbackModel === options.model) delete options.fallbackModel // Claude Code refuses to start on a fallback that is the model itself
    assertSafe(options, !!s.bypassPermissions)
    if (!eng && !remote && launch.args.length) options.extraArgs = { ...options.extraArgs, ...claudeExtraArgs(launch.args), ...(model ? { model } : {}) } // after assertSafe: the owner's own flags, already screened for bypass and permission flags (cleanArgs); a --model there is a default, so a session's own goes before it
    let q: Query
    const holder: { p?: RemoteProcess } = {}
    try { q = eng ? eng.query(ctx, s, { prompt: input, options }) : env.query({ prompt: input, options }) } catch (e) { return failNow(ctx, s, cliError(e)) }
    if (!eng && !remote) lowerSession(s.id)
    l = { query: q, input, abort, rec: s, resumed: !!s.sdkSessionId, done: false, ...(taken ? { ready: true as const } : {}), ...(remote ? { remoteOf: () => holder.p } : {}), ...(s.bypassPermissions ? { bypassOk: true as const } : {}), ...(!eng && c.auth === 'cli' ? { plan: true } : {}) }
  }
  if (!taken) delete s.unread
  if (!taken && !l.pty) handed(s, [...(ahead?.q ?? []), ...(by && first && !goal ? [heldOf(first, slashFirst ? { ...by, cmd: true } : by, extra)] : [])]) // the brief of a new session is on its record already
  const sender: By | null = by === undefined ? (originOf(s) === 'user' ? { from: 'owner' } : { from: 'bot', botId: s.agentId }) : by
  if ((!eng || s.engine === 'codex') && sender && first && !taken && !goal && !(s.sdkSessionId && first === 'Continue.')) senderRow(ctx, s, `${SENDER[sender.from]}: ${first.slice(0, NOTE_MAX)}`, slashFirst ? { ...sender, cmd: true } : sender, true, extra?.refs) // the brief is the first row of the tab, as the one who sent it
  if (l.pty) (l.typed ??= []).push({ text, at: clock.now() })
  const live = l
  if (live.pty) s.pty = true
  else delete s.pty
  live.activeAt = clock.now()
  if (s.sleepingAt) { delete s.sleepingAt; if (s.notice?.kind === 'info' && s.notice.text.startsWith('Sleeping')) clearNotice(s) } // woken by a message: one process again
  livesOf(ctx).set(s.id, live)
  live.launchEnv = launch.env
  if (tellCut) live.toldCut = true
  if (rides) { delete s.nextCtx; delete s.bashCtx } // only once the start has taken it
  if (by?.from === 'owner' && !taken && !goal) { if (ahead) takeHeld(ctx, s, (m) => ahead.q.includes(m)); delete s.queuePaused }
  termRegister(ctx, {
    id: s.id, agentId: s.agentId, cli: engineLabel(s), title: s.title, startedAt: clock.now(), live: () => livesOf(ctx).has(s.id),
    seed: () => events(ctx, s.id, 0, 1000).map(codeEventText).join(''),
    // the owner typing into the pty counts as input for a Bot's stop card (the route is owner-only)
    ...(live.pty ? { write: (d: string) => { if (!isTermReply(d)) s.ownerInputAt = clock.now(); live.pty!.write(d) }, resize: (cols: number, rows: number) => live.pty!.resize(cols, rows) } : {}),
  })
  if (!taken) settleTasks(ctx, s, 'stopped') // whatever the last process left running is dead; a resumed run starts with none. One taken over never stopped, so its tasks go on until it says they ended
  s.live = true
  delete s.limitWait
  if (withContract) s.contractSent = true
  s.startedAt ??= clock.now()
  if (!taken) s.step = 'Starting'
  for (const k of (taken ? ['error', 'endedAt'] : ['waiting', 'error', 'endedAt']) as ('waiting' | 'error' | 'endedAt')[]) delete s[k]
  if (s.notice && s.notice.kind !== 'offline' && s.notice.kind !== 'restarting') delete s.notice // a new start answers an old failure; an outage or a restart goes on until it is over
  if (!live.pty && !taken) live.start = { first, ...(addDirs ? { addDirs } : {}), ...(extra ? { extra } : {}), by: sender ? { ...sender, quiet: true } : null }
  if (s.resumeAt && !eng) live.pinned = live.start
  if (!taken) setState(ctx, s, 'running')
  else save(ctx, s, true)
  try {
    // A relaunch while a row is still open (resume, engine fallback) must not add a second one: finishHandle closes only one, so extras read Running forever.
    for (const t of ctx.tasks.list(s.agentId)) if (t.handle === `claude-code:${s.id}` && t.status === 'running') ctx.tasks.finish(t.id, 'done', undefined, false)
    ctx.tasks.start(s.agentId, 'cli', s.title, undefined, {
      handle: `claude-code:${s.id}`, sessionId: (s.parent?.agentId === s.agentId ? s.parent.sessionId : undefined) || ctx.agents.get(s.agentId)?.currentSessionId, cwd: s.cwd,
      logPath: path.join(ctx.cfg.dataRoot, 'jobs', `claude-${s.id}.log`), watchPid: false, quietEnd: true, // the session's own card and notice say how it ended
    })
  } catch (e) { log.error('claude-code', '[claude-code] job register failed:', { extra: errMsg(e) }) }
  if (!live.pty) void pump(ctx, live)
}

/** Startup budget for the TUI's first hook (SessionStart); tests shrink it through `timing`. */
export const STARTUP_MS = 45_000
export const timing = { /** Scales provider-error backoff and the usage-limit wait (tests shrink it). */ retryScale: 1, /** An interrupt the process does not confirm in this long is reported as not responding. */ interruptMs: 10_000, steerGraceMs: 30_000, startupMs: STARTUP_MS, pollMs: 250, submitMs: 150, gitMs: 5000, sealMs: 5000, /** Tasks ended with no follow-up turn: how long before the deferred finish runs. */ bgGraceMs: 20_000, /** After a computer's hello, how long before its session is started again (the daemon has just reconnected; give it a moment). */ offlineSettleMs: 5000, /** A session waits this long for an offline computer, then fails once. */ offlineMaxMs: 24 * 3600_000, /** A respawned process this long up is healthy: the restart budget resets. */ healthyMs: 60_000 }
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'PermissionDenied', 'TaskCreated', 'TaskCompleted', 'Elicitation']
/** Hook events onHook reads by name; any other one is still noted (a hook Tabs injects but this file does not know). */
const KNOWN_HOOKS = new Set([...HOOK_EVENTS, 'StatusLine'])
// eslint-disable-next-line no-control-regex
/** The TUI lays words out with cursor-column moves, not spaces: CSI n G / n C become one space before everything else is stripped. */
const stripAnsi = (t: string): string => t.replace(/\x1b\[[0-9;]*[GC]/g, ' ').replace(/\x1b[_P][^\x1b]*(?:\x1b\\|$)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<=>]*[ -/]*[@-~]|\x1b[()][A-Z0-9]/g, '').replace(/\r/g, '').replace(/[ \t]+/g, ' ')

/** The files an interactive session leaves in jobs/ (hook lines, settings with its secret, cost marker, log). */
export function dropJobFiles(ctx: Ctx, id: string): void {
  for (const f of ['hooks.jsonl', 'hooks.jsonl.cost', 'settings.json', 'mcp.json', 'log']) fs.rmSync(path.join(ctx.cfg.dataRoot, 'jobs', `claude-${id}.${f}`), { force: true })
}

/** One Claude Code hook payload (a JSON line from the hooks file) -> session state. */
function onHook(ctx: Ctx, l: Live, h: Record<string, unknown>): void {
  const s = l.rec
  const ev = h.hook_event_name
  if (l.done) return
  if (ev === 'StatusLine') { // Claude Code's own running cost; display only, and not progress (it fires while the TUI sits idle)
    const cost = (h.status as { cost?: { total_cost_usd?: unknown } } | undefined)?.cost?.total_cost_usd
    if (typeof cost === 'number' && Number.isFinite(cost) && cost > s.costUsd && cost < 1e6) (s.costUsd = cost, save(ctx, s))
    return
  }
  l.activeAt = clock.now()
  if (ev !== 'Notification') delete l.blocked // any real progress means the terminal prompt was answered
  if (typeof h.permission_mode === 'string') s.ccMode = h.permission_mode // Shift+Tab in the terminal, or our own control
  const running = () => { if (s.state === 'waiting' || s.state === 'idle') (delete l.idleAt, setState(ctx, s, 'running')) }
  if (ev === 'SessionStart') {
    if (typeof h.session_id === 'string') { s.sdkSessionId = h.session_id; delete s.forkOnResume; delete s.cleared }
    if (typeof h.model === 'string') s.model = h.model
    s.step = 'Thinking'
    delete s.error
    if (s.state === 'waiting') setState(ctx, s, 'running') // the trust prompt was answered
    else save(ctx, s, true)
  } else if (ev === 'UserPromptSubmit') {
    const flat = (x: string): string => x.replace(/\s+/g, ' ').trim()
    const prompt = typeof h.prompt === 'string' ? flat(h.prompt) : ''
    const own = l.typed ?? []
    const txt = own.map((x) => x.text)
    // Exactly what Tabs typed (several queued sends may arrive joined as one prompt). Anything else was typed in the terminal: shown as that, never as the owner.
    let used = prompt ? txt.findIndex((x) => flat(x) === prompt) : -1
    let take = used >= 0 ? 1 : 0
    if (!take && prompt) for (let k = 2; k <= own.length; k++) if (flat(txt.slice(0, k).join(' ')) === prompt) { used = 0; take = k; break }
    if (take) own.splice(used, take)
    else if (prompt) note(ctx, s, `${SENDER.terminal}: ${prompt.slice(0, 500)}`, { from: 'terminal' })
    if (s.state === 'idle') s.turnAt = clock.now()
    delete s.error
    s.step = 'Thinking'
    running()
    save(ctx, s, true)
  } else if (ev === 'PreToolUse' && typeof h.tool_name === 'string') {
    const input = (h.tool_input && typeof h.tool_input === 'object' ? h.tool_input : {}) as Record<string, unknown>
    s.step = stepOf(s.cwd, h.tool_name, input)
    l.toolSince = clock.now()
    const p = EDIT.has(h.tool_name) ? pathOf(input) : undefined
    if (typeof h.tool_use_id === 'string') { (l.open ??= new Set()).add(h.tool_use_id); addEvent(ctx, s.id, { kind: 'tool_use', id: h.tool_use_id, name: h.tool_name, input: EDIT.has(h.tool_name) ? { ...(p ? { file_path: p } : {}) } : capEventInput(h.tool_name, input) }) } // an edit's contents are the diff's, not the transcript's
    if (p) addFile(s, p)
    running()
    save(ctx, s, true)
  } else if (ev === 'PostToolUse' || ev === 'PostToolUseFailure') {
    delete l.toolSince
    if (typeof h.tool_use_id === 'string' && l.open?.delete(h.tool_use_id)) {
      const r = h.tool_response as { stdout?: unknown; stderr?: unknown; content?: unknown; is_error?: unknown } | string | undefined
      const out = EDIT.has(String(h.tool_name)) ? '' // the response carries the file's contents
        : typeof r === 'string' ? r
        : r && (typeof r.stdout === 'string' || typeof r.stderr === 'string') ? [r.stdout, r.stderr].filter((x): x is string => typeof x === 'string' && !!x).join('\n')
        : textOf(r?.content) || (typeof h.error === 'string' ? h.error : '')
      addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: h.tool_use_id, ...outputTail(out), isError: ev === 'PostToolUseFailure' || (typeof r === 'object' && !!r?.is_error) })
    }
    if (s.state === 'waiting') (setState(ctx, s, 'running'), s.step = 'Thinking')
  } else if (ev === 'Notification') {
    if (h.notification_type !== 'permission_prompt') { if (h.notification_type !== 'idle_prompt' && typeof h.message === 'string' && h.message.trim()) note(ctx, s, `Claude Code: ${h.message.slice(0, 1000)}`); return }
    if (s.waiting) { s.step = 'Waiting for your approval'; return save(ctx, s, true) } // a Tabs card already asked (PermissionRequest hook)
    s.step = 'Needs your approval in the terminal'
    setState(ctx, s, 'waiting')
    env.report(ctx, s, 'is waiting for the owner to approve a step in its terminal')
  } else if (ev === 'Stop') {
    s.turns++ // no SDK result on this path: a Stop is one turn
    for (const id of l.open ?? []) addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: id, tail: 'Did not finish', isError: true }) // denied or cut: no Post hook comes
    l.open?.clear()
    l.typed = l.typed?.filter((x) => x.at >= (s.turnAt ?? 0)) // what Tabs typed before this turn began and never arrived is stale
    const tt = transcriptTokens(h.transcript_path, claudeConfigRoot(ctx, s, os.homedir())) // transcript totals include earlier turns of a resumed session
    if (tt) {
      s.tokens = tt.tokens
      if (tt.last) s.context = ctxOf(tt.last, windowFor(tt.model, undefined, s.model), tt.cached !== undefined ? { cachedPct: tt.cached } : undefined)
    }
    if (typeof h.last_assistant_message === 'string' && h.last_assistant_message.trim()) {
      s.lastText = redactSecrets(h.last_assistant_message.slice(0, LAST))
      lastFull.set(s.id, h.last_assistant_message)
      addEvent(ctx, s.id, { kind: 'text', text: h.last_assistant_message.slice(0, 20_000) })
    }
    if (s.cc?.maxTurns && s.turns >= s.cc.maxTurns) { note(ctx, s, `Reached the limit of ${s.cc.maxTurns} turns; Resume continues it`); finish(ctx, l, 'idle'); return shut(l) }
    turnEnded(ctx, l)
  } else if (ev === 'StopFailure') {
    const err = typeof h.error === 'string' ? h.error : 'unknown error'
    const detail = (typeof h.error_details === 'string' && h.error_details) || err
    if (typeof h.last_assistant_message === 'string' && h.last_assistant_message.trim()) (s.lastText = redactSecrets(h.last_assistant_message.slice(0, LAST)), lastFull.set(s.id, h.last_assistant_message))
    s.error = `${/rate.?limit|usage.?limit/i.test(err) ? 'Claude usage limit reached' : 'Claude Code turn failed'}: ${detail}`
    sayLog(ctx, s, s.error) // the error bar shows it
    delete s.step
    delete l.toolSince
    l.idleAt = clock.now()
    sealThen(ctx, l, () => { setState(ctx, s, 'idle'); turnFailed(ctx, s, s.error ?? err) })
  } else if (ev === 'SubagentStart' || ev === 'SubagentStop') note(ctx, s, `Subagent${typeof h.agent_type === 'string' && h.agent_type ? ` ${h.agent_type}` : ''} ${ev === 'SubagentStart' ? 'started' : 'finished'}`)
  else if (ev === 'PreCompact') { s.step = 'Compacting the conversation'; save(ctx, s, true) }
  else if (ev === 'PostCompact') note(ctx, s, `Conversation compacted${typeof h.trigger === 'string' ? ` (${h.trigger})` : ''}`)
  else if (ev === 'PermissionDenied') note(ctx, s, `Claude Code denied ${typeof h.tool_name === 'string' ? h.tool_name : 'a tool'}${typeof h.reason === 'string' ? ` (${h.reason})` : ''}`)
  else if (ev === 'TaskCreated' || ev === 'TaskCompleted') { if (taskOf(ctx, s, { type: 'system', subtype: ev === 'TaskCreated' ? 'task_started' : 'task_notification', task_id: String(h.task_id ?? h.id ?? ''), description: String(h.task_subject ?? h.subject ?? h.description ?? ''), task_type: 'todo', status: 'completed' })) save(ctx, s, true) }
  else if (ev === 'Elicitation') note(ctx, s, `${typeof h.mcp_server_name === 'string' ? h.mcp_server_name : 'An MCP server'} is asking for input in the Terminal view`)
  else if (typeof ev === 'string' && !KNOWN_HOOKS.has(ev)) note(ctx, s, `Claude Code hook ${ev}`) // a hook event this file does not know yet still shows
}

/**
 * Default (auth 'cli', unless interactive is false): the real `claude` TUI under tmux, so the owner can watch and type into it. Null (tmux missing, launch failed) -> the SDK path runs instead.
 * Tradeoffs, all deliberate: the CLI prompts in its terminal unless the PermissionRequest hook answers (prompts.ask -> approval or question card). Claude Code hooks (--settings) append each
 * event to a jsonl file we tail: SessionStart = ready, Stop = turn end (idle), Notification = waiting in the terminal. Steering types into the pty.
 * The pty gets `env -i` plus the stripped SDK env, never Tabs' own credentials.
 */
function spawnInteractive(ctx: Ctx, s: Rec, text: string, e: Record<string, string | undefined>, cli: string | undefined, model: string | undefined, addDirs?: string[]): Live | undefined {
  const tools = hookTools()
  // Hooks are how the terminal's approvals reach Tabs: without them the session would sit at its own prompts, so use the SDK path (which gates tools itself).
  if ('missing' in tools) { note(ctx, s, missingToolNote(tools.missing)); return undefined }
  const { tr, sed, head, cat, curl } = tools.paths
  const jobs = path.join(ctx.cfg.dataRoot, 'jobs')
  const settings = path.join(jobs, `claude-${s.id}.settings.json`)
  const hooksFile = path.join(jobs, `claude-${s.id}.hooks.jsonl`)
  const q = (x: string): string => `'${x.replace(/'/g, `'\\''`)}'`
  const cmd = `${tr} '\\n' ' ' >> ${q(hooksFile)}; echo >> ${q(hooksFile)}`
  // PreToolUse and PermissionRequest (fires only when the TUI would prompt) ask the server and prints Claude's hook JSON, waiting for the owner up to a day.
  // No answer (curl fails, 204, server gone) = exit 0 with no output = the TUI's own prompt.
  // Appends only when the cost changed (the TUI runs this on every refresh). Prints nothing: the status line stays empty.
  const statusCmd = `p=$(cat); c=$(printf '%s' "$p" | ${sed} -n 's/.*"total_cost_usd": *\\([0-9.eE+-]*\\).*/\\1/p' | ${head} -n 1); [ -n "$c" ] && [ "$c" = "$(${cat} ${q(`${hooksFile}.cost`)} 2>/dev/null)" ] && exit 0; printf '%s' "$c" > ${q(`${hooksFile}.cost`)}; printf '{"hook_event_name":"StatusLine","status":%s}\\n' "$(printf '%s' "$p" | ${tr} '\\n' ' ')" >> ${q(hooksFile)}`
  const secret = newHookSecret(s.id)
  const permCmd = `p=$(cat); printf '%s' "$p" | ${tr} '\\n' ' ' >> ${q(hooksFile)}; echo >> ${q(hooksFile)}; printf '%s' "$p" | ${curl} -sf -m 86400 -X POST -H ${q(`x-hook-secret: ${secret}`)} --data-binary @- ${q(`http://127.0.0.1:${ctx.cfg.port}/claude-code-hook/${s.id}`)}; exit 0`
  try {
    fs.mkdirSync(jobs, { recursive: true })
    fs.writeFileSync(hooksFile, '', { mode: 0o600 })
    const own = ccSettings(s.cc) ?? {} // the owner's settings file, sandbox and output style for this session: Tabs's own keys (deny list, hooks, status line) win
    const ownPerm = (own.permissions && typeof own.permissions === 'object' ? own.permissions : {}) as Record<string, unknown>
    const ownHooks = (own.hooks && typeof own.hooks === 'object' ? own.hooks : {}) as Record<string, unknown[]>
    const hooks = { ...ownHooks, ...Object.fromEntries(HOOK_EVENTS.map((ev) => [ev, [...(Array.isArray(ownHooks[ev]) ? ownHooks[ev] : []), { hooks: [{ type: 'command', command: ev === 'PermissionRequest' || ev === 'PreToolUse' ? permCmd : cmd, ...(ev === 'PermissionRequest' || ev === 'PreToolUse' ? { timeout: 86400 } : {}) }] }]])) }
    fs.writeFileSync(settings, JSON.stringify({ ...own, permissions: { ...ownPerm, deny: [...(Array.isArray(ownPerm.deny) ? ownPerm.deny : []), ...denyRules(ctx, s), ...(s.cc?.disallowedTools ?? [])] }, statusLine: { type: 'command', command: statusCmd }, hooks }), { mode: 0o600 }) // carries the hook secret
    fs.chmodSync(settings, 0o600)
    fs.chmodSync(hooksFile, 0o600) // mode only applies on create
  } catch (err) { log.error('claude-code', '[claude-code] hooks setup failed:', { extra: errMsg(err) }) }
  const args = claudeArgs({ prompt: text, mode: s.startMode === 'ask' ? 'ask' : config(ctx).permissions.mode, model, cont: continuesFolder(s), resume: s.sdkSessionId, fork: !!s.forkOnResume, settings, addDirs, effort: s.effort, global: useGlobalSetup(ctx) || (originOf(s) === 'user' && !s.tainted), plain: originOf(s) === 'user', mcpConfig: writeMcpConfig(ctx, s.id, forSession(ctx, { id: s.id, ...(s.repoId ? { repoId: s.repoId } : {}), trusted: originOf(s) === 'user' && !s.tainted }, (t) => note(ctx, s, t)).servers), ccMode: s.bypassPermissions ? BYPASS : s.cc?.mode, bypass: !!s.bypassPermissions, noHint: !!s.cc?.systemPrompt, extra: ccArgs(s.cc && s.cc.fallbackModel === model ? { ...s.cc, fallbackModel: undefined } : s.cc, { debugFile: path.join(jobs, `claude-${s.id}.debug.log`), plain: originOf(s) === 'user', cardHint: CARD_HINT }) })
  const pairs = Object.entries(ttyEnv(e)).flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${v}`]))
  const proc = env.spawnPty('env', ['-i', ...pairs, cli ?? 'claude', ...args], s.cwd)
  if (!proc) return undefined
  s.ccMode = s.bypassPermissions ? BYPASS : s.cc?.mode ?? CLI_MODE[s.startMode === 'ask' ? 'ask' : config(ctx).permissions.mode] ?? 'default' // the mode it starts in (--permission-mode): a Shift+Tab switch counts from here until a hook says otherwise
  s.pid = proc.pid
  if (proc.pid) deprioritize(proc.pid)
  termSource(ctx, s.id, 'pty')
  let ready = false
  let trust = false
  let seen = ''
  const signedOut = (): boolean => /choose the text style|syntax theme|login method|not logged in|please run \/login|\/login|invalid api key|sign in/i.test(seen)
  const SIGN_IN = "Claude Code isn't signed in on this computer. Open a terminal there, run `claude`, finish setup and sign-in, then Resume this session."
  /** Last ~300 chars of the output, minus blank lines and box-drawing art. */
  const tail = (): string => seen.split('\n').map((x) => x.trim()).filter((x) => x && !/^[\s─-╿]+$/.test(x)).join('\n').slice(-300)
  proc.stdout.on('data', (b: Buffer) => {
    const d = b.toString()
    termAppend(ctx, s.id, d)
    seen = (seen + stripAnsi(d)).slice(-2000)
    if (ready || trust || !/trust\s*this\s*folder/i.test(seen)) return
    trust = true
    s.error = `Claude Code is asking whether to trust ${s.cwd}. Open the Log from this task's card in the chat and choose \u201cYes, I trust this folder\u201d, then it starts.`
    s.step = 'Needs you: trust this folder in the terminal'
    sayLog(ctx, s, s.error)
    setState(ctx, s, 'waiting')
    env.report(ctx, s, 'is waiting for the owner to trust the folder in its terminal')
  })
  const l: Live = { query: { interrupt: async () => proc.write('\x1b'), close: () => void proc.kill() } as unknown as Query, input: new PushQueue<SDKUserMessage>(), abort: new AbortController(), rec: s, resumed: false, done: false, pty: proc }
  let off = 0
  let buf = ''
  const poll = setInterval(() => {
    try {
      const fd = fs.openSync(hooksFile, 'r')
      try {
        const n = fs.fstatSync(fd).size
        if (n <= off) return
        const chunk = Buffer.alloc(n - off)
        fs.readSync(fd, chunk, 0, chunk.length, off)
        off = n
        buf += chunk.toString()
      } finally { fs.closeSync(fd) }
    } catch { return } // not created yet
    const lines = buf.split('\n')
    buf = lines.pop()!
    for (const ln of lines) {
      let h: Record<string, unknown>
      try { h = JSON.parse(ln) } catch { continue }
      if (h.hook_event_name === 'SessionStart') (ready = true, startup && clearTimeout(startup))
      try { onHook(ctx, l, h); beat(ctx, l.rec) } catch (err) { log.error('claude-code', '[claude-code] hook failed:', { extra: errMsg(err) }) }
    }
  }, timing.pollMs)
  poll.unref()
  const startup: NodeJS.Timeout | undefined = setTimeout(() => {
    if (ready || trust || l.done) return
    const last = tail()
    s.error = signedOut() ? SIGN_IN : `Claude Code didn't start within ${Math.round(timing.startupMs / 1000)}s. ${last ? `Last terminal output: ${last}` : 'No terminal output. Check that `claude` is signed in by running it once in Terminal.'}`
    s.step = 'Not responding'
    sayLog(ctx, s, s.error)
    save(ctx, s, true)
    env.report(ctx, s, `failed to start: ${s.error}`)
  }, timing.startupMs)
  startup.unref()
  l.unwatch = () => (clearInterval(poll), clearTimeout(startup), dropHookSecret(s.id))
  proc.on('close', (code) => {
    if (l.done) return
    if (code !== 0) { // null = killed by a signal (node-pty reports no code then); that is a failure, not a clean end
      const out = tail()
      finish(ctx, l, 'failed', !ready && signedOut() ? SIGN_IN : `${code === null ? 'claude was killed' : `claude exited with status ${code}`}${out ? `: ${out}` : ''}`)
    }
    else { finish(ctx, l, 'idle'); env.report(ctx, s, 'ended its terminal session') }
  })
  return l
}

/** Persist the record and spawn the SDK query. The caller has already passed `admit`. */
export const startSession = async (ctx: Ctx, rec: Rec, first: string = rec.prompt, by?: By, extra?: Extra): Promise<void> => { // `first`: what the first turn is told when it is not the brief itself (a handoff digest)
  rec.phase ??= 'running'
  sessions(ctx).put(rec)
  startBuf.set(rec.id, [])
  try {
    await ensureBrowserMcp(ctx, rec) // spawn is sync and needs the host's url
    try { assertRunning(ctx); if (!endedMeanwhile(ctx, rec)) spawn(ctx, rec, first, undefined, by, extra) } catch (e) { sessions(ctx).del(rec.id); throw e } // refused: leave no queued record behind. Stopped meanwhile: it stays as stopped
  } finally { drainStart(ctx, rec.id) }
}

/** Messages sent while a session is still starting (before its process exists): held here, then queued behind the first turn. A start or resume registers its id; `steer` appends. */
type Held = HeldMsg
const startBuf = new Map<string, Held[]>()
/** Being started (its folder, the browser host, a secret), with no process yet: a Stop has nothing to end and is noted for the start instead (continue.ts noteStop). */
export const isStarting = (id: string): boolean => startBuf.has(id)
/** Messages the server holds for a session right now: queued behind its turn plus held while it starts. */
export const queuedCount = (ctx: Ctx, id: string): number => ((livesOf(ctx).get(id)?.rec ?? sessions(ctx).get(id))?.held?.filter((m) => !m.goal).length ?? 0) + (startBuf.get(id)?.length ?? 0) + (livesOf(ctx).get(id)?.inCli?.length ?? 0) // a session whose process is gone still holds what was saved with it
function drainStart(ctx: Ctx, id: string): void {
  if (readingSecret.has(id)) return // the start goes on: startAfter ends it
  const held = startBuf.get(id)
  startBuf.delete(id)
  keepStarting(ctx, id, undefined)
  if (!held?.length) return
  const l = livesOf(ctx).get(id)
  if (l) { (l.rec.held ??= []).push(...held); save(ctx, l.rec) }
  else {
    const s = sessions(ctx).get(id)
    if (!s) return
    sayLog(ctx, s, `${held.length} message${held.length === 1 ? '' : 's'} not delivered: the session did not start`)
    const owners = held.filter((m) => m.from === 'owner').length
    if (owners) addEvent(ctx, s.id, { kind: 'queue', state: 'dropped', count: owners })
  }
}

/** What the task can do at the end, in one plain sentence (the event log, the start tool result and the Bot's brief all say it). */
/** The same plan for the owner's tab, in plain words (shipNote is what the model is told). */
export const shipLine = (ship: CodeShip): string => (ship.mode === 'pr' ? `Will go up as a pull request into ${ship.base}.` : `Not pushed: ${ship.why}.`) + (ship.baseStale ? ' The base could not be refreshed from the remote (offline), so the local copy of it was used.' : '')
export const shipNote = (ship: CodeShip): string => `${ship.mode === 'pr' ? `Ships as a pull request into ${ship.base}${ship.authorised ? ' (authorised when the owner approved the start)' : ''}` : `Ships as a branch only (nothing is pushed): ${ship.why}`}.${ship.baseStale ? ' The base could not be refreshed from the remote (offline), so the local copy of it was used.' : ''}`

/** A short branch name: the first four words of the title, letters and digits only ("Run the build watcher. SCEN:hang" gives run-the-build-watcher). */
export const slug = (t: string): string => t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 4).join('-').slice(0, 32).replace(/-+$/, '') || 'session'
/** The task branch name for a title; the start card shows it before the session exists. */
export const defaultBranch = (title: string, prefix = ''): string => {
  const tail = `-${uid().slice(0, 4)}`
  const room = 64 - tail.length - prefix.slice(prefix.lastIndexOf('/') + 1).length // the directory is the last segment: prefix tail + slug + hex must fit WORKTREE_NAME
  return `${prefix}${slug(title).slice(0, Math.max(1, room))}${tail}`
}

/** Where a session starts when nobody said: the repo checkout ('current') only when the agent makes its own worktree and Tabs follows it (the SDK path, which sees EnterWorktree);
 *  otherwise Tabs makes one ('new') so the work is isolated and checkpointed. The pty path has no EnterWorktree hint or follower, so it counts as unable. An explicit choice never reaches here. */
export function defaultWorkspace(ctx: Ctx, engine: CodeEngineId): 'new' | 'current' {
  const c = config(ctx)
  if (c.workspace) return c.workspace
  if (engine !== 'claude-code') return registeredEngine(engine)?.makesOwnWorktree ? 'current' : 'new'
  return c.interactive === true && c.auth === 'cli' ? 'new' : 'current'
}
/** Create the record (resolving repo, worktree and Bot), then start it. Shared by the routes and the Bot tool. */
export async function create(ctx: Ctx, o: { agentId: string; /** The computer to run on (a CodeMachine id); missing = the repo's computer, else the last one used, else the server's own. */ machineId?: string; engine?: CodeEngineId; source: Initiator; origin?: 'user' | 'agent'; repoId: string; worktree?: string; branch?: string; prompt: string; title?: string; model?: string; effort?: Rec['effort']; resume?: string; confirm?: boolean; tainted?: boolean; taintSources?: string[]; parent?: Rec['parent']; /** The owner approved the start card that said the task may push its branch and open a PR. */ authorised?: boolean; /** A scratch session (scratch.ts): no repo, a fresh git folder of its own. */ scratch?: boolean; /** Participant Bots (control.ts): omit = just `agentId`; `[]` = an owner-started session no Bot has joined (the New tab). `agentId` stays the home chat and the approval modes that govern it. */ bots?: string[]; /** The engine account (profile id) to run under; omitted or `default` = the CLI's own sign-in. */ profile?: string ; /** The mode the owner picked on the New tab (ownerstart.ts). */ startMode?: CodeMode; ownerMode?: true; /** Full access never covers it. */ noSkip?: true; /** The session whose agent started this one (delegate.ts), and the commit its worktree branches from instead of the fetched base. */ delegatedBy?: string; startRef?: string; /** The branch or ref a new worktree starts from instead of the repo's base (New tab). */ base?: string; /** Staged progress and cancel for a new worktree (wtsetup.ts). */ setup?: Setup; /** Files the start page attached (ownerstart.ts): ride the first message. */ extra?: Extra; /** Claude Code's own options for this session (ccopts.ts; already validated for who asked). */ cc?: CodeCcOptions; /** Run in bypassPermissions: refused unless the owner's switch allows it (bypass.ts). */ bypass?: boolean; /** Multi-repository worktree (taskfolder.ts): the project repositories (their folders) to give a worktree each. */ repos?: string[] }, /** Keep this id (a session moved here from another server). */ forceId?: string): Promise<Rec | CodeNeedsConfirm> {
  assertRunning(ctx)
  const cmd = o.origin === 'user' ? undefined : commandRefusal(o.prompt) // every Bot- or routine-made session, however it starts
  if (cmd) throw new HttpError(400, `Not started: ${cmd}`)
  const ask = admit(ctx, o.confirm)
  if (ask) return ask
  const id = forceId ?? uid()
  if (forceId && sessions(ctx).get(forceId)) throw new HttpError(409, 'This server already has that session')
  // Nobody named a computer: the owner's ranked list decides (place.ts). A folder, commit or conversation that exists only here stays here.
  const free = !o.machineId && !o.resume && !o.scratch && !o.delegatedBy && !o.startRef && !o.repos?.length && (!o.worktree || o.worktree === 'new' || o.worktree === 'none') ? repoOf(ctx, o.repoId) : undefined
  const at = free ? await place(ctx, free, { worktree: o.worktree !== 'none', peers: false }) : undefined
  if (!at) return createAdmitted(ctx, o, id)
  ctx.audit.log('claude_code_placed', o.agentId, { repo: at.repo.label, machine: at.machine.id })
  try { return await createAdmitted(ctx, { ...o, repoId: at.repo.id, machineId: at.repo.machineId ?? at.machine.id }, id) } finally { at.release() }
}
/** Codex and Cursor on another computer: its own CLI and sign-in, started through its daemon. Refused plainly when the engine cannot run there, is off, has an account (a server-side home), or its CLI is not on that computer. */
async function admitRemoteEngine(ctx: Ctx, engine: CodeEngineId, machine: { id: string; label: string }, profile?: string): Promise<void> {
  const e = registeredEngine(engine)
  const bin = remoteBinOf(e)
  if (!e || !bin) throw new HttpError(400, `Only Claude Code can run on ${machine.label} for now. Pick ${CODE_ENGINE_LABELS['claude-code']}, or run on the server.`)
  if (profile && profile !== 'default') throw new HttpError(400, `An engine account lives on this server. A ${CODE_ENGINE_LABELS[engine]} session on ${machine.label} uses that computer's own sign-in, so pick no account, or run on the server.`)
  e.admit(ctx, { remote: true }) // plugin off: refused whatever is installed there
  const found = await remoteBinPath(ctx, machine.id, bin).catch((x) => { throw new HttpError(409, errMsg(x)) })
  if (!found) throw new HttpError(409, missingOn(e, ctx, machine.id))
}
/** Will this start run on another computer? Asked before the engine is picked (a Bot's own engine is checked for where it runs). */
function startsAway(ctx: Ctx, o: { machineId?: string; repoId: string; scratch?: boolean }): boolean {
  try {
    const repo = o.scratch ? undefined : repoOf(ctx, o.repoId)
    return !resolveMachine(ctx, o.machineId ?? (repo ? repoMachine(repo) : undefined)).server
  } catch { return false } // the real resolution below says why
}
async function createAdmitted(ctx: Ctx, o: Parameters<typeof create>[1], id: string): Promise<Rec> {
  const engine = o.engine ?? pickEngine(ctx, o.agentId, { remote: startsAway(ctx, o) }) // throws when the chosen engine is not available (on another computer: when its plugin is off)
  const autoCompactAt = ctx.settings.get().codeAutoCompact || undefined // the owner's auto-compact threshold, unless the start named its own
  let start: ReturnType<typeof startModel>
  const prof = o.profile && o.profile !== 'default' ? getProfile(ctx, engine, o.profile) : undefined
  if (o.profile && o.profile !== 'default' && !prof) throw new HttpError(400, `No such ${CODE_ENGINE_LABELS[engine]} account`)
  let repo = o.scratch ? undefined : repoOf(ctx, o.repoId)
  if (!repo && !o.scratch) throw new HttpError(404, `No such repo "${o.repoId}"`)
  if (repo) repo = await redetect(ctx, repo) // a folder that gained or lost its .git since it was approved
  const why0 = engineProblem(repo, engine, CODE_ENGINE_LABELS[engine])
  if (why0) throw new HttpError(409, why0) // this project switched the engine off: a new session never starts on it
  const pModel = o.model ?? (engine === 'claude-code' && repo ? String(effective(ctx, repo.id, 'model')) || undefined : undefined) // the project's (else all projects') default model, for a start that names none
  start = startModel({ model: pModel, key: limitKey({ engine, ...(prof ? { profile: prof } : {}) }), fallback: repo ? String(effective(ctx, repo.id, 'fallbackModel')) : ctx.settings.get().codeFallbackModel, now: clock.now() }) // the fallback model while the plan is out of usage
  const plain = !!repo && vcsOf(repo) === 'none'
  if (!ctx.agents.get(o.agentId)) throw new HttpError(404, 'No such Bot')
  const idle = !o.prompt.trim() && !o.resume // no brief: the folder opens (files, diff, terminal) and nothing is sent until someone types
  const title = (o.title?.trim() || placeholderTitle(o.prompt) || (o.resume ? 'Resumed session' : 'New session')).slice(0, 200) // a brief's first line until the low model names it (below)
  const want = o.machineId ?? (repo ? repoMachine(repo) : undefined)
  if (repo && o.machineId && !(isServerMachine(ctx, o.machineId) && isServerMachine(ctx, repo.machineId)) && o.machineId !== repo.machineId) throw new HttpError(400, `"${repo.label}" is on ${machineLabel(ctx, repo.machineId)}, not ${machineLabel(ctx, o.machineId)}. Pick that computer, or add the folder there.`)
  const machine = resolveMachine(ctx, want)
  const remote = !machine.server
  if (o.bypass) { const why = bypassProblem(ctx, { engine, remote, tainted: o.tainted }); if (why) throw new HttpError(403, `Not started: ${why}`) }
  if (remote && o.scratch) throw new HttpError(400, `A scratch folder lives on the server, so it cannot run on ${machine.label}. Pick a project there, or run on the server.`)
  if (remote && engine !== 'claude-code') await admitRemoteEngine(ctx, engine, machine, o.profile)
  if (remote && !plain && (o.worktree === 'new')) throw new HttpError(400, `A task worktree is made on the server, so a session on ${machine.label} works in the folder itself. Choose "Current folder".`)
  const setup = o.setup ?? beginSetup(ctx, undefined)
  const multi = !!o.repos?.length && !remote && !o.scratch && !o.resume && (o.worktree === undefined || o.worktree === 'new')
  const wt = multi ? 'new' : plain ? 'none' : o.worktree || (remote || o.resume || o.scratch || (o.origin === 'user' && (repo?.defaults?.workspace ?? (repo && !remote ? readRootProjectFile(repo.path).workspace : undefined) ?? defaultWorkspace(ctx, engine)) === 'current') ? 'none' : 'new') // a resume names its own folder
  let cwd = repo?.path ?? ''
  let branch: string | undefined
  let madeWt: string | undefined
  let task: MadeTask | undefined
  let blocking: string[] = [] // setup actions the agent waits for
  let ship: CodeShip
  try {
    if (o.scratch) {
      await assertRoom(ctx)
      const made = await makeScratch(ctx, id)
      cwd = made.cwd; branch = SCRATCH_BRANCH; madeWt = made.cwd
      ship = { mode: 'branch', why: SCRATCH_WHY, baseSha: made.baseSha }
    } else if (repo && multi) { // a task folder: one worktree per chosen repository (taskfolder.ts)
      setup.stage('check')
      if (o.base && !REF_OK.test(o.base)) throw new HttpError(400, 'That base branch name is not usable')
      if (!plain) { const nested = await nestedRefusal(repo.path); if (nested) throw new HttpError(400, nested) }
      if (o.tainted && layoutRefusal(repo)) throw new HttpError(403, 'This project builds its worktrees with its own layout command, which a session that read untrusted content cannot start.')
      const rb = plain ? undefined : (setup.stage('fetch', `git fetch origin ${o.base ?? repo.base}`), await resolveBase(repo.path, o.base ?? repo.base, setup.signal))
      const branchPlanned = o.branch?.trim() ? undefined : await branchPlan(ctx, o.agentId, o.prompt, title, config(ctx))
      const name = o.branch?.trim() || defaultBranch(branchPlanned!.title, branchPlanned!.prefix)
      setup.stage('checkout', `git worktree add: ${o.repos!.length + (plain ? 0 : 1)} repositories`)
      if (!plain && layoutRefusal(repo)) { // the project's own approved layout command makes every checkout: it is told which repositories were chosen
        const made = await makeLayoutWorktree(repo, { branch: name, base: o.startRef ?? rb!.ref, parent: worktreeParent(repo, config(ctx)), signal: setup.signal, lockFor: id, repositories: [repo.path, ...o.repos!] })
        task = { root: path.dirname(made!.path), projectPath: made!.path, primary: made!, repos: [], extraDirs: [] }
      } else task = await createTaskFolder(repo, { branch: name, ...(o.base ? { base: o.base } : {}), ...(rb ? { primaryBase: o.startRef ?? rb.ref } : {}), parent: worktreeParent(repo, config(ctx)), selected: o.repos!, signal: setup.signal, sid: id })
      cwd = task.primary?.path ?? task.projectPath
      if (task.primary) {
        branch = task.primary.branch; madeWt = task.primary.path
        await prepareWorktree(repo, effective(ctx, repo.id, 'submodules') as 'recursive' | 'top' | 'skip', cwd, setup)
        ship = await resolveShip({ freshBranch: true, hasOrigin: rb!.hasOrigin, base: rb!.base, baseSha: rb!.sha, baseStale: rb!.stale, authorised: o.authorised, cwd, forge: repo.forge })
      } else ship = { mode: 'branch', why: 'This task folder holds several repositories; each is committed, pushed and opened as a pull request on its own from the Git view' }
      setup.stage('start')
    } else if (repo && plain) { // no git here: no worktree, branch, base or push; the folder itself is the workspace
      const here = remote ? (await remoteExec(ctx, machine.id, `test -d ${shq(repo.path)}`).catch((e) => { throw new HttpError(409, errMsg(e)) })).exitCode === 0 : fs.existsSync(repo.path)
      if (!here) throw new HttpError(400, `Folder not found${remote ? ` on ${machine.label}` : ''}: ${repo.path}`)
      ship = { mode: 'branch', why: PLAIN_NOTE }
    } else if (repo && remote) {
      if ((await remoteExec(ctx, machine.id, `test -d ${shq(repo.path)}`).catch((e) => { throw new HttpError(409, errMsg(e)) })).exitCode !== 0) throw new HttpError(400, `Folder not found on ${machine.label}: ${repo.path}`)
      ship = await resolveShip({ freshBranch: false, hasOrigin: false })
    } else if (repo && wt === 'new') {
      // From the freshly fetched remote base, never the checkout's HEAD; a failed fetch (offline) is recorded as stale, not hidden.
      setup.stage('check')
      const nested = await nestedRefusal(repo.path)
      if (nested) throw new HttpError(400, nested)
      if (o.base && !REF_OK.test(o.base)) throw new HttpError(400, 'That base branch name is not usable')
      setup.stage('fetch', `git fetch origin ${o.base ?? repo.base}`)
      const rb = await resolveBase(repo.path, o.base ?? repo.base, setup.signal)
      const plan = o.branch?.trim() ? undefined : await branchPlan(ctx, o.agentId, o.prompt, title, config(ctx))
      setup.stage('checkout', `git worktree add ${rb.ref}`)
      const name = o.branch?.trim() || defaultBranch(plan!.title, plan!.prefix)
      if (o.tainted && layoutRefusal(repo)) throw new HttpError(403, 'This project builds its worktrees with its own layout command, which a session that read untrusted content cannot start.')
      const made = (await makeLayoutWorktree(repo, { branch: name, base: o.startRef ?? rb.ref, parent: worktreeParent(repo, config(ctx)), signal: setup.signal, lockFor: id })) ?? await addWorktree(repo.path, name, o.startRef ?? rb.ref, { dir: worktreeParent(repo, config(ctx)), signal: setup.signal, ...fastOpt(ctx, repo) }, false, id)
      cwd = made.path
      branch = made.branch
      madeWt = made.path
      await prepareWorktree(repo, effective(ctx, repo.id, 'submodules') as 'recursive' | 'top' | 'skip', made.path, setup)
      const scripted = { ...repo, projectScripts: !!repo.projectScripts }
      { const plan = o.origin === 'user' ? setupPlan(scripted) : { run: [], waiting: [] }; queueSetupActions(plan.run, setup, plan.waiting) } // only approved commands run (sec-7-07); the rest are named as waiting
      if (o.origin === 'user' && !o.tainted) blocking = blockingSetup(scripted)
      if (!blocking.length) setup.stage('start')
      ship = await resolveShip({ freshBranch: true, hasOrigin: rb.hasOrigin, base: rb.base, baseSha: rb.sha, baseStale: rb.stale, authorised: o.authorised, cwd, forge: repo.forge })
    } else if (repo) {
      const real = (p: string) => { try { return fs.realpathSync(p) } catch { return p } }
      const hit = (await worktrees(repo.path)).find((w) => real(w.path) === real(wt === 'none' ? repo.path : wt))
      if (!hit) throw new HttpError(400, 'That folder is not a worktree of this repo')
      cwd = hit.path
      branch = hit.branch
      ship = await resolveShip({ freshBranch: false, hasOrigin: false })
    } else throw new HttpError(400, 'No repo')
  } catch (e) {
    // A cancelled or failed setup leaves no record, so nothing would list the worktree it made: take it back (unforced, git keeps anything it could lose).
    if (task) await removeTaskRepos({ id, taskFolder: task.root, taskRepos: task.repos }).catch(() => [])
    if (repo && madeWt && !o.scratch) await removeWorktree(repo.path, madeWt, id).then(() => (branch ? git(repo.path, ['branch', '-d', branch]) : undefined)).catch(() => {})
    throw e instanceof HttpError ? e : setup.signal.aborted ? cancelled() : new HttpError(400, errMsg(e))
  }
  // .env and the like, before anything runs in the new worktree; only for work the owner started from their own words
  const included = repo && madeWt && !o.scratch && o.origin === 'user' && !o.tainted ? await copyIncluded(repo.path, madeWt).then(copiedLine, () => undefined) : undefined
  const rec: Rec = {
    id, agentId: o.agentId, ...(o.bots ? { bots: [...new Set(o.bots)] } : {}), ...(o.startMode ? { startMode: o.startMode, ...(o.ownerMode ? { ownerMode: true as const } : {}) } : {}), ...(o.noSkip ? { noSkip: true as const } : {}), ...(o.delegatedBy ? { delegatedBy: o.delegatedBy } : {}), repoId: repo?.id ?? SCRATCH_REPO, ...(plain ? { vcs: 'none' as const } : {}), ...(o.scratch ? { scratch: true as const } : {}), cwd, launchCwd: cwd, machineId: machine.id, machineLabel: machine.label, ...(remote ? { remote: true as const } : {}), ...(branch ? { branch } : {}), madeWt: madeWt ?? '', title, prompt: o.prompt.trim() || (idle ? '' : 'Continue.'), ...(start.model ? { model: start.model } : {}), ...(start.usingFallback ? { usingFallback: start.usingFallback } : {}), ...(o.effort && engine === 'claude-code' ? { effort: o.effort } : {}), ...(engine === 'claude-code' && (o.cc || autoCompactAt) ? { cc: { ...o.cc, ...(autoCompactAt && o.cc?.autocompact === undefined ? { autocompact: autoCompactAt } : {}) } } : {}), ...(o.bypass ? { bypassPermissions: true as const } : {}), source: o.source, origin: o.origin === 'user' ? 'user' : 'agent', ...(engine !== 'claude-code' ? { engine } : {}), ...(prof ? { profile: { id: prof.id, name: prof.name } } : {}),
    ...(o.resume ? { sdkSessionId: o.resume } : {}), state: 'queued', live: false, parent: o.parent ?? { agentId: o.origin === 'user' ? 'owner' : o.agentId }, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: clock.now(), ...(o.tainted ? { tainted: true, ...(o.taintSources?.length ? { taintSources: o.taintSources } : {}) } : {}), ship, phase: 'running', ...(repo?.permissionMode === 'edits' && wt === 'new' ? { editsAuto: true as const } : {}),
  }
  if (task) { rec.taskFolder = task.root; rec.taskRepos = task.repos; if (task.extraDirs.length && engine === 'claude-code') rec.cc = { ...rec.cc, addDirs: [...(rec.cc?.addDirs ?? []), ...task.extraDirs] } } // folders outside the project folder are the agent's extra folders
  // A start refused after its worktree was made (a clash) leaves no record, so nothing would ever list that worktree: take it back. Unforced: git keeps anything it could lose.
  const undoWt = async (): Promise<void> => { if (task && !sessions(ctx).get(id)) await removeTaskRepos({ id, taskFolder: task.root, taskRepos: task.repos }).catch(() => []); if (repo && madeWt && !o.scratch && !sessions(ctx).get(id)) await removeWorktree(repo.path, madeWt, id).then(() => (branch ? git(repo.path, ['branch', '-d', branch]) : undefined)).catch(() => {}) }
  if (blocking.length) {
    setup.stage('script', `${blocking.join(', ')}: the agent starts when this finishes`)
    await runAutomatic(ctx, rec, 'worktree-create', { only: 'blocking', signal: setup.signal }).catch(() => {}) // a failed script is in the session; the agent still starts
    if (setup.signal.aborted) { await undoWt(); throw cancelled() }
    setup.stage('start')
  }
  const why = clashOf(ctx, o.origin === 'agent' ? o.agentId : undefined, cwd, o.resume) // no await between this check, the claim and the record being stored
  if (why) { await undoWt(); throw new HttpError(409, `Not started: ${why}.`) }
  if (o.origin === 'user') setLastMachine(ctx, machine.id) // only the owner's own choice moves the picker's default
  const release = reserve(cwd)
  try {
    if (idle) { rec.state = 'idle'; rec.phase = phaseOf(rec); sessions(ctx).put(rec); syncCard(ctx, rec) } // the same record a closed session leaves: the first message resumes it
    else await startSession(ctx, rec, undefined, undefined, o.extra)
  } catch (e) { if (o.scratch) removeScratchDir(ctx, cwd); await undoWt(); throw e } finally { release() } // a refused start leaves no empty scratch folder
  setup.done()
  if (included) note(ctx, rec, included)
  if (task) note(ctx, rec, `Task folder ready: ${task.repos.length + (task.primary ? 1 : 0)} repositories on ${task.primary?.branch ?? task.repos[0]?.branch ?? 'the session branch'} in ${task.root}`)
  if (wt === 'new' && madeWt && !o.scratch) note(ctx, rec, `Worktree ready: ${rec.branch ?? 'detached'} in ${rec.cwd}`)
  if (wt === 'new' && madeWt && !o.scratch) void runAutomatic(ctx, rec, 'worktree-create', blocking.length ? { only: 'background' } : {}).catch(() => {}) // project file setup actions (off unless the repo switched them on)
  if (originOf(rec) !== 'user') note(ctx, rec, shipLine(ship)) // an owner session ships when the owner asks, so the tab does not announce a ship plan
  if (rec.editsAuto) note(ctx, rec, 'Auto-approving file edits in this worktree; shell commands still ask')
  if (!o.title?.trim() && o.prompt.trim()) env.name(ctx, rec.id, o.prompt, title)
  return sessions(ctx).get(rec.id) ?? rec
}

const need = (ctx: Ctx, id: string): Rec => {
  const s = livesOf(ctx).get(id)?.rec ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  return s
}

/** The word before a logged message: who sent it (the structured `from` on the event is what the UI trusts). */
/** Bytes a terminal emulator sends by itself (focus and mouse reports, query replies): not the owner typing. */
const isTermReply = (d: string): boolean => /^(?:\x1b\[(?:[IO]|<[\d;]*[Mm]|M[\s\S]{3}|[?>]?[\d;]*[cRnt])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))+$/.test(d)
/** The tab shows what the owner typed in full (a 500 cut clipped long messages mid-word); the tab folds anything past its own cap. */
const NOTE_MAX = 20_000
const SENDER = { owner: 'Owner', bot: 'Bot', system: 'Relay', terminal: 'Terminal' } as const
/** Who a piece of text is from, as the worker reads it. */
export const senderOf = (ctx: Ctx, by: By): string => (by.from === 'owner' ? 'Owner' : by.from === 'bot' ? (by.name ?? `Bot ${ctx.agents.get(by.botId ?? '')?.name ?? ''}`.trim()).replace(/[[\]\n]/g, '') : by.from === 'terminal' ? 'Terminal' : 'Relay')
/**
 * The real guard is the sender line fromLine puts first, which nobody else can write. This strip is narrow on purpose: it removes only a copy of Tabs' OWN label
 * format at a line start (`[Owner] `, `[Bot <name>] `, `[Relay] `, `[System] `, `[Terminal] `, `[<name> (outside agent)] `, optionally ` (queued)`, in square or fullwidth
 * brackets, followed by a space and text on that line) and the session-goal line. Case-sensitive, never inside ``` fences or backticks: keys like `owner:`, code, TOML tables and markdown links stay.
 */
const OWN_LABEL = /^[ \t]*\[(?:Owner|Relay|System|Terminal|Bot(?: [^\]\n]+?)?|[^\]\n]+ \(outside agent\))(?: \(queued\))?\] +(?=\S)/
const GOAL_LABEL = /^[ \t]*\[Session goal, set by the owner: [^\n]*\][ \t]*/
export function stripForged(text: string): string {
  let fenced = false
  return text.split('\n').map((line) => {
    if (/^[ \t]*```/.test(line)) { fenced = !fenced; return line }
    if (fenced) return line
    let n = line.normalize('NFKC'), prev = ''
    if (!OWN_LABEL.test(n) && !GOAL_LABEL.test(n)) return line // untouched, not even normalised
    while (n !== prev) { prev = n; n = n.replace(OWN_LABEL, '').replace(GOAL_LABEL, '') }
    return n
  }).join('\n')
}
/** A Bot's or outside agent's text as the worker gets it: its own sender line first, and any sender label it wrote at a line start removed, so it cannot pose as the owner. */
export const fromLine = (ctx: Ctx, by: By, text: string): string => `[${senderOf(ctx, by)}] ${stripForged(text)}`
/** Non-owner text typed into a terminal session: one line (a newline would submit early), no control bytes (Esc sequences, a stray Enter), and no shell escape, slash command or memory line at its start. */
export function ptyText(text: string): string {
  const t = text.normalize('NFKC').replace(/[ \t]*\r?\n[ \t]*/g, ' ').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
  if (/^\s*[!/#]/.test(t)) throw new HttpError(400, 'A message from a Bot or an outside agent cannot start with !, / or # in a terminal session: shell escapes, slash commands and memory lines are the owner\'s.')
  return t
}

export async function steer(ctx: Ctx, id: string, text: string, priority: 'now' | 'next' = 'now', size?: { cols: number; rows: number }, expectedTurnId?: string, by: By = { from: 'owner' }, extra?: Extra): Promise<void> {
  assertRunning(ctx)
  undoGuard(id)
  const s = need(ctx, id)
  refuseArchived(s)
  if (text.trim()) reactivate(s)
  stale(s, expectedTurnId)
  const l = livesOf(ctx).get(id)
  const held = startBuf.get(id)
  if (!l && !held) throw new HttpError(409, 'The session is not running; resume it first')
  if (by.from === 'owner' && text.trim()) s.ownerInputAt = clock.now() // a Bot's stop inside 10 minutes of this needs a card (control.ts)
  if (by.from === 'bot' && planOpen(ctx, s)) throw new HttpError(409, 'The owner must answer the plan first.')
  if (!l) { // still starting: hold the words, they go out behind the first turn
    if (!text.trim()) throw new HttpError(400, 'Nothing to send')
    if (extra) throw new HttpError(409, 'The session is still starting. Send the words alone, or attach once it is up.')
    const m: Held = { text, from: by.from, botId: by.botId, ...(by.name ? { name: by.name } : {}) }
    held!.push(m)
    m.seq = senderSeq(ctx, s, `${SENDER[by.from]} (queued): ${text.slice(0, NOTE_MAX)}`, by)
    keepStarting(ctx, id, held)
    return
  }
  if (by.from === 'bot' && l.pty) text = ptyText(text)
  if (size) { l.cols = size.cols; l.rows = size.rows; l.pty?.resize(size.cols, size.rows) }
  if (!text.trim()) {
    if (size) return
    throw new HttpError(400, 'Nothing to send')
  }
  if (extra?.goal && (goalDelivered(s, extra.goal.id) || s.held?.some((m) => m.goal?.id === extra.goal!.id))) return // the same goal change again (a retried request, a replay): once only
  if (l.respawn) { // a crash restart is waiting out its backoff: the new process gets it
    hold(ctx, s, by, text, extra)
    if (extra?.goal) return // the goal shows once, as its own note (setGoal), not as a message bubble
    return senderRow(ctx, s, `${SENDER[by.from]} (queued): ${text.slice(0, NOTE_MAX)}`, by, undefined, extra?.refs)
  }
  if (extra && l.pty) throw new HttpError(409, "This session runs in the terminal, which can't take attachments. Send the words alone.")
  const moved = priority === 'now' && by.from === 'owner' && canMove(l) && await moveAside(l.query, l.movable!) // what is running keeps running, and the words go in at the next step
  const shown = text, tail = (extra?.tail ?? '') + (by.from === 'owner' && !text.startsWith('/') ? takeContext(id) : '') // text files and @file contents ride the words (`tail`); `shown` is what the log, the transcript and lastBrief say
  if (l.pty) {
    if (by.from === 'bot' || by.wait) { // never type a Bot's text into a line the owner is half-way through, or over a running turn: hold it until idle
      if (s.state === 'running' || s.state === 'waiting' || ownerTyping(s)) {
        hold(ctx, s, by, shown)
        return senderRow(ctx, s, `${SENDER[by.from]} (queued): ${shown.slice(0, NOTE_MAX)}`, by)
      }
    }
    const said = (by.from === 'bot' ? fromLine(ctx, by, shown) : shown) + tail
    ;(l.typed ??= []).push({ text: said, at: clock.now() })
    l.pty.write(said) // typed into the TUI; it decides whether that queues or interrupts
    await new Promise((r) => setTimeout(r, timing.submitMs)) // a long chunk is taken as a paste, so the Enter must arrive separately to submit
    l.pty.write('\r')
    return senderRow(ctx, s, `${SENDER[by.from]}: ${shown.slice(0, NOTE_MAX)}`, by)
  }
  if (by.from === 'owner' && s.queuePaused && !extra?.goal) { // a new message resumes a paused queue and goes out behind it
    delete s.queuePaused
    if (s.held?.length) {
      const cmd = !extra && (isCodexCompact(s, shown) || !s.engine && routeSlash(shown, knownCommands(s), true) === 'hold')
      hold(ctx, s, cmd ? { ...by, cmd: true } : by, shown, tail ? { blocks: [], refs: [], ...extra, tail } : extra)
      const h = s.held![s.held!.length - 1]!
      h.seq = senderSeq(ctx, s, `${SENDER[by.from]} (queued): ${shown.slice(0, NOTE_MAX)}`, cmd ? { ...by, cmd: true } : by, undefined, extra?.refs)
      save(ctx, s)
      if (s.state === 'idle' && !l.respawn) flushQueued(ctx, l)
      return
    }
  }
  // Same PushQueue the turn is already reading. Nothing is killed or restarted.
  const held2 = !!(l.retryTimer || l.limitTimer) // a held turn (provider backoff, usage-limit wait): the owner's message ends the wait and starts the work now
  if (held2) { clearTimeout(l.retryTimer); clearTimeout(l.limitTimer); l.retryTimer = l.limitTimer = undefined; delete s.limitWait }
  const wake = s.state === 'idle' || held2
  const slash = by.from === 'owner' && !extra && isCodexCompact(s, shown) ? (wake ? 'run' : 'hold') : by.from === 'owner' && !s.engine && !extra ? routeSlash(shown, knownCommands(s), !wake) : 'chat' // a known command: held behind a running turn, sent whole and plain at idle
  if (slash === 'hold') { // never filed into the running turn as the owner's words: it runs when the turn ends, like the CLI's own queue of commands
    hold(ctx, s, { ...by, cmd: true }, shown)
    return senderRow(ctx, s, `${SENDER[by.from]} (queued): ${shown.slice(0, NOTE_MAX)}`, { ...by, cmd: true })
  }
  if ((!l.ready || extra?.goal) && !wake) priority = 'next' // a goal change never rides a running turn (the CLI would read `/goal` as words): it waits for the turn's end. // no turn exists to interrupt before the engine's init: queue it behind the first
  const codex = s.engine === 'codex' || s.engine === 'cursor' // Codex's app-server (and Cursor's Run.steer) fold the words in natively; Cursor's worker echoes the uuid too. // its app-server folds the words in with `turn/steer` (query.ts) and echoes the uuid like the CLI; priority 'now' keeps the interrupt path there, so it never goes through sendNowQueued
  const direct = !wake && by.from === 'owner' && !by.wait && (!s.engine || codex) && l.ready && !extra?.goal && !s.held?.some((m) => m.cmd) // the CLI can take it now: its own queue holds it and attaches it to the next tool result of this turn (or runs it right after the turn)
  if (priority === 'now' && direct && !codex && l.inCli?.length) { senderRow(ctx, s, `${SENDER[by.from]}: ${shown.slice(0, NOTE_MAX)}`, by, undefined, extra?.refs); return sendNowQueued(ctx, l, shown, extra, tail, moved) } // earlier `next` words are with the CLI: everything goes in order, after the abort
  if (priority === 'next' && direct) {
    const uuid = randomUUID()
    const bash = by.from === 'owner' ? takeRiders(s) : ''
    const entry: CliEntry = { uuid, text: shown, msg: { text: shown, from: 'owner', ...(tail + bash ? { tail: tail + bash } : {}), ...(extra?.refs.length ? { refs: extra.refs } : {}) }, ...(extra?.blocks.length ? { blocks: extra.blocks } : {}) }
    ;(l.inCli ??= []).push(entry)
    l.seq = (l.seq ?? 0) + 1 // a turn end that is sealing now must not publish idle: the CLI starts this message's turn next if no tool result takes it first
    l.over = false // the CLI starts a turn with it
    l.input.push(userMsg(shown + tail + bash, 'next', extra?.blocks, uuid))
    s.lastBrief = shown; save(ctx, s)
    entry.seq = senderSeq(ctx, s, `${SENDER[by.from]} (queued): ${shown.slice(0, NOTE_MAX)}`, by, undefined, extra?.refs) // muted until the CLI's echo of this uuid says it was taken
    mirrorCli(s, l.inCli); save(ctx, s, true)
    return
  }
  if (priority === 'next' && !wake) { // held, then sent as its own message when the turn ends
    hold(ctx, s, by, shown, extra)
    if (extra?.goal) return // no bubble: the goal shows once, as its own note (setGoal)
    const seq = senderSeq(ctx, s, `${SENDER[by.from]} (queued): ${shown.slice(0, NOTE_MAX)}`, by, undefined, extra?.refs)
    { const h = s.held![s.held!.length - 1]!; h.seq = seq; save(ctx, s) }
    return
  }
  l.seq = (l.seq ?? 0) + 1
  if (priority === 'now' && !wake && !moved && !l.over) { // the CLI aborts what is in flight and answers with a result: not an end of turn
    l.steered = true
    if (by.from === 'owner') for (const a of pendingAsks.get(s) ?? []) if (a.approvalId) ctx.gate.skip(a.approvalId, 'You steered') // the CLI may not withdraw an ask it is parked on: close the card now so it never says Approve for a call that was cut. Only the owner's steer: a Bot never settles an ask (RT2), and gate.skip is recorded as the owner's act
  }
  const said = by.from === 'bot' ? fromLine(ctx, by, shown) : shown
  const bash = slash === 'run' || by.from !== 'owner' ? '' : takeRiders(s) // commands the owner ran in bash mode ride their next message, as in Claude Code (never a slash command's: it must reach the CLI whole)
  if (extra?.goal) { claimGoal(s, extra.goal.id); save(ctx, s) }
  const kept = extra?.goal ? undefined : heldOf(shown, slash === 'run' ? { ...by, cmd: true } : by, { blocks: [], refs: [], ...extra, tail: tail + bash })
  if (kept) handed(s, [kept])
  l.over = false
  const msg = userMsg((wake ? beginTurn(ctx, s, said, slash === 'run' || !!extra?.goal) : said) + tail + bash, slash === 'run' ? undefined : moved ? 'next' : priority, extra?.blocks)
  l.input.push(extra?.goal ? markGoal(msg, extra.goal.text) : msg)
  if (!wake) (s.lastBrief = shown, save(ctx, s))
  if (kept) kept.seq = senderSeq(ctx, s, `${SENDER[by.from]}: ${shown.slice(0, NOTE_MAX)}`, slash === 'run' ? { ...by, cmd: true } : by, undefined, extra?.refs) // in at once (a held `next` returned above): "(queued)" here made the tab mute it for the whole turn, with no queue event to clear it
  if (wake) {
    delete l.idleAt
    l.activeAt = clock.now()
    s.step = 'Thinking'
    setState(ctx, s, 'running')
  }
}

/** The owner types into a session (POST /sessions/:id/send), any time: the starting Bot may be sending too. `steer` interrupts the running turn; otherwise it queues behind it, after whatever either side already queued. A session whose process closed is resumed with the text. */
export async function ownerSend(ctx: Ctx, id: string, text: string, steerNow: boolean, extra?: Extra, wait?: boolean): Promise<{ queued: boolean }> {
  const s = need(ctx, id)
  refuseArchived(s)
  if (!text.trim()) throw new HttpError(400, 'Nothing to send')
  s.ownerInputAt = clock.now()
  if (!livesOf(ctx).has(id) && !startBuf.has(id)) {
    if (extra && (extra.blocks.length || extra.tail || extra.refs.length)) throw new HttpError(409, 'This session has closed. Send a message without attachments to wake it, then attach.')
    save(ctx, s, true) // resume() reads a fresh copy: the clock must be stored first, or a closed session loses the owner's input (stop card, stay-open)
    const r = await resume(ctx, id, text, undefined, undefined, { from: 'owner' }, extra)
    if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Send again once memory is free.`)
    return { queued: false }
  }
  const busy = s.state === 'running' || s.state === 'waiting'
  await steer(ctx, id, text, steerNow ? 'now' : 'next', undefined, undefined, wait && !steerNow ? { from: 'owner', wait: true } : undefined, extra)
  return { queued: busy && !steerNow }
}

/** Internal: Stop all (haltSessions) and the stop path use it. No tool or route exposes it. */
export async function interrupt(ctx: Ctx, id: string, expectedTurnId?: string): Promise<void> {
  const s = need(ctx, id)
  stale(s, expectedTurnId)
  const l = livesOf(ctx).get(id)
  if (!l) throw new HttpError(409, 'The session is not running')
  if (s.held?.length || l.inCli?.length) s.queuePaused = true // Stop holds what waits, until Resume or a new message
  if (l.pty) return void l.pty.write('\x1b') // Esc: the TUI's own interrupt
  if (s.state === 'running' || s.state === 'waiting') l.interrupted = true
  clearTimeout(l.steerEnd); l.steerEnd = undefined; l.steered = false // the owner's stop wins over a pending steer
  clearTimeout(l.retryTimer); clearTimeout(l.limitTimer); l.retryTimer = l.limitTimer = undefined; delete s.limitWait // and over a held turn
  if (l.respawn) { delete s.step; return finish(ctx, l, 'idle') } // a crash restart was waiting out its backoff: the process is already gone, so end the session here (Resume continues it) rather than leave a live record nothing runs behind
  const q = l.query as unknown as { cancelAsyncMessage?: (uuid: string) => Promise<boolean> }
  const pulled = pullFromCli(s, l.inCli, q.cancelAsyncMessage?.bind(q), (e, msg) => { s.queuePaused = true; if (e.blocks) heldBlocks.set(msg, e.blocks); save(ctx, s, true) })
  let t: NodeJS.Timeout | undefined
  const answered = await Promise.race([l.query.interrupt().then(() => true, () => true), new Promise<boolean>((r) => { t = setTimeout(() => r(false), timing.interruptMs) })]) // the process may already be gone; the timer is cleared on the next line, so it is not unref'd (an unref'd one lets a process with nothing else pending exit mid-wait)
  clearTimeout(t)
  if (answered) await Promise.race([pulled, new Promise<void>((r) => { t = setTimeout(r, timing.interruptMs) })]) // one that answers late still comes back (above)
  clearTimeout(t)
  if (!s.held?.length) delete s.queuePaused // the engine kept everything: nothing here to hold
  if (!answered) { // Stop (the same route) closes the query and the SDK kills the process; the owner is told it is the way out
    s.step = 'Not responding. Force stop to kill it'
    setNotice(ctx, s, { kind: 'info', text: `The session did not confirm the interrupt in ${Math.round(timing.interruptMs / 1000)}s. Force stop kills it.` })
    ctx.audit.log('claude_code_interrupt_unconfirmed', s.agentId, { sessionId: s.id })
    return save(ctx, s, true)
  }
  delete s.step
  denyWaiting(ctx, s)
  l.idleAt = clock.now()
  await new Promise<void>((done) => sealThen(ctx, l, () => { setState(ctx, s, 'idle'); done() }, done))
  save(ctx, s, true)
}

/** When the live session last went idle, if it is idle. */
export const idleSinceOf = (ctx: Ctx, id: string): number | undefined => livesOf(ctx).get(id)?.idleAt

/** The owner ends a usage-limit wait early ("Resume now"): the held turn goes out at once. */
export function resumeNow(ctx: Ctx, id: string): void | Promise<void> {
  const s = need(ctx, id)
  const l = livesOf(ctx).get(id)
  if (!l && s.limitWait) return liftKept(ctx, s, true)
  if (!l?.liftLimit || !l.limitTimer) throw new HttpError(409, 'The session is not waiting for a usage limit')
  l.liftLimit(true)
}

const lifting = new Set<string>()
/** A wait that outlived its process (a restart) is over: the session is reopened and goes on. */
async function liftKept(ctx: Ctx, s: Rec, early: boolean): Promise<void> {
  if (lifting.has(s.id)) return
  lifting.add(s.id)
  try {
    if (!early) clearLimited(limitKey(s))
    const r = await resume(ctx, s.id, CONTINUE_AFTER_PAUSE, undefined, undefined, { from: 'system', quiet: true })
    if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Try again once memory is free.`)
    const l = livesOf(ctx).get(s.id)
    if (l) l.afterLimit = true
    sayLog(ctx, s, early ? 'Resumed by the owner' : 'Usage limit lifted: continuing')
  } catch (e) {
    if (early) throw e
    const cur = sessions(ctx).get(s.id)
    if (cur?.limitWait && !cur.live) { cur.limitWait.at = clock.now() + 5 * 60_000; cur.step = limitStep(cur.limitWait.at, false); save(ctx, cur, true) } // no room for it now: again in five minutes
  } finally { lifting.delete(s.id) }
}

/** A live session between turns: nothing running, no approval. Rewind may close it (see `closeIdle`). */
export const isIdleLive = (s: Pick<Rec, 'live' | 'state' | 'waiting'>): boolean => s.live && s.state === 'idle' && !s.waiting

/** Closes an idle live session's process without ending its story (state stays idle; the next message resumes it, which is where a rewind's `resumeSessionAt` takes effect). False when it is not idle or holds queued messages. */
export function closeIdle(ctx: Ctx, id: string): boolean {
  const l = livesOf(ctx).get(id)
  if (!l || !isIdleLive(l.rec) || l.rec.held?.length || startBuf.has(id) || heldTasks(l).length) return false // background tasks die with the process
  finish(ctx, l, 'idle')
  shut(l)
  return true
}

/** `byOwner`: the owner's own Stop (route or phone button): messages still held are dropped with a note and no offer to send them again. */
/**
 * Stop a session and return only once its process is confirmed gone (the daemon's exit for a session on another computer). A move to another server relies on this:
 * exactly one `claude --resume <id>` exists at any time. Throws when the exit cannot be confirmed (the computer is offline: the process may still run there).
 */
export async function stopConfirmed(ctx: Ctx, id: string, ms = 20_000): Promise<void> {
  const s = need(ctx, id)
  if (!livesOf(ctx).has(id) && s.remoteRun) throw new HttpError(409, 'This session is still reconnecting to its computer, so its process cannot be confirmed stopped yet. Try again in a moment.')
  const p = livesOf(ctx).get(id)?.remoteOf?.()
  await stop(ctx, id, true)
  if (!p || p.exitCode !== null || p.signalCode !== null) return
  await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new HttpError(409, 'The session did not confirm that it stopped, so it was not moved.')), ms); p.once('exit', () => { clearTimeout(t); res() }) })
}

export async function stop(ctx: Ctx, id: string, byOwner = false): Promise<void> {
  const l = livesOf(ctx).get(id) ?? sealingOf(ctx).get(id)
  const s = l?.rec ?? need(ctx, id)
  if (!l) {
    if (reconnecting.has(id)) { stopReconnecting(ctx, s); return void measure(ctx, s, true) }
    if (s.sleepingAt && !s.live && s.state !== 'stopped' && s.state !== 'failed') { // asleep (suspendIfStale): no process to stop, so End closes the record without waking it
      delete s.sleepingAt
      s.endedAt = clock.now()
      setState(ctx, s, 'stopped')
      return void measure(ctx, s, true)
    }
    if (s.state !== 'queued' && !s.limitWait) return
    delete s.limitWait; delete s.step; clearNotice(s)
    s.endedAt = clock.now()
    setState(ctx, s, 'stopped')
    return void measure(ctx, s, true)
  }
  if (byOwner) l.ownerStop = true
  finish(ctx, l, 'stopped')
  shut(l)
  void measure(ctx, s, true)
}

/**
 * F1: Stop all. Deny the cards waiting on the owner, then interrupt (Esc / query.interrupt) every session mid-turn. Nothing is killed: stop, status and logs stay open.
 * Returns how many sessions were interrupted.
 */
export function haltSessions(ctx: Ctx): number {
  denyPendingHalted(ctx)
  let n = 0
  for (const [id, l] of livesOf(ctx)) {
    if (l.rec.state !== 'running' && l.rec.state !== 'waiting') continue
    n++
    void interrupt(ctx, id).catch(() => {}) // one session failing to interrupt must not stop the rest
  }
  return n
}

/** The attached pty's pid, for crash recovery's liveness check. */
export const livePid = (ctx: Ctx, id: string): number | undefined => livesOf(ctx).get(id)?.pty?.pid

/** The running session's query, for a mid-session model switch (modelswitch.ts). */
export const liveQuery = (ctx: Ctx, id: string): { query: Query; pty: boolean; rec: Rec; bypassOk: boolean; launchEnv?: Record<string, string | undefined> } | undefined => { const l = livesOf(ctx).get(id); return l && { query: l.query, pty: !!l.pty, rec: l.rec, bypassOk: !!l.bypassOk, launchEnv: l.launchEnv } } // rec: the live record, the one the runner keeps writing

/** The live terminal of a session, for controls typed as keys (sessionctl.ts). */
export const livePty = (ctx: Ctx, id: string): PtyProc | undefined => livesOf(ctx).get(id)?.pty

/** `addDirs`: extra folders the resumed session may work in (recovery passes the worktree). */
/** `by` is the caller's, never the session's: the owner's route, a Bot's tool call and the post-restart relay each name themselves. */
export async function resume(ctx: Ctx, id: string, prompt?: undefined, confirm?: boolean, addDirs?: string[]): Promise<CodeNeedsConfirm | undefined>
export async function resume(ctx: Ctx, id: string, prompt: string | undefined, confirm: boolean | undefined, addDirs: string[] | undefined, by: By, extra?: Extra): Promise<CodeNeedsConfirm | undefined>
export async function resume(ctx: Ctx, id: string, prompt?: string, confirm?: boolean, addDirs?: string[], by?: By, extra?: Extra): Promise<CodeNeedsConfirm | undefined> {
  const queue = queueAsked.delete(id) // read before any await: it is this call's
  assertRunning(ctx)
  undoGuard(id)
  const s = need(ctx, id)
  refuseArchived(s)
  if (prompt?.trim()) reactivate(s)
  if (!prompt?.trim() && !queue && !s.prompt && !s.sdkSessionId && !livesOf(ctx).has(id)) return // opened with no brief and never spoken to: reopen idle, the first message starts it
  if (livesOf(ctx).has(id) || startBuf.has(id)) throw new HttpError(409, 'The session is already running; send it work with code message')
  if (by?.from === 'bot' && prompt?.trim() && planOpen(ctx, s)) throw new HttpError(409, 'The owner must answer the plan first.')
  const ask = admit(ctx, confirm)
  if (ask) return ask
  const why = resumeProblem(ctx, s) // after admit (plugin off, cap, memory) so those answers stay as they were
  if (why) throw new HttpError(409, `Not resumed: ${why}.`)
  const away = s.remote && s.machineId && !ctx.bridge.isOnline(s.machineId) ? machineLabel(ctx, s.machineId) : undefined
  if (away) { setNotice(ctx, s, { kind: 'offline', text: `Waiting for ${away} to come online`, machine: away }); ctx.audit.log('claude_code_offline_resume', s.agentId, { sessionId: s.id, machine: away }) } // never a crash: the start below fails fast and the session waits (waitForMachine), the restart budget untouched
  if (s.stopAsked) { delete s.stopAsked; sessions(ctx).put(s) } // this start answers an earlier Stop; one pressed from here on is seen below
  startBuf.set(id, [])
  try {
    const bad = await ensureFolder(ctx, s, (t) => note(ctx, s, t)) // the folder was removed behind our back: rebuild it from the branch
    if (bad) { failNow(ctx, s, bad); return void keepRefused(ctx, s, prompt, by, extra) }
    await ensureBrowserMcp(ctx, s)
    if (livesOf(ctx).has(id)) throw new HttpError(409, 'The session is already running; send it work with code message') // a second resume raced the host start
    const no = endedMeanwhile(ctx, s)
    if (no) { closeBrowserMcp(ctx, id); throw new HttpError(409, no) } // Stop or Stop all pressed during the waits above
    const lost = by?.from === 'system' && by.quiet && prompt?.trim() ? lostWords(s) : [] // an automatic continuation: what the owner had just sent goes with it
    delete s.error
    spawn(ctx, s, lost.length ? withLost(ctx, s, s.sdkSessionId ? prompt!.trim() : '', lost) : prompt?.trim() || (queue ? '' : s.sdkSessionId ? 'Continue.' : s.prompt), addDirs, prompt?.trim() || queue ? by : null, extra ?? lostExtra(ctx, s, lost))
    if (livesOf(ctx).has(id)) { if (lost.length) { resent(s, lost); save(ctx, s) } }
    else if (s.error) keepRefused(ctx, s, prompt, by, extra)
  } finally { drainStart(ctx, id) }
}

/** The start was refused before a process existed (no folder, no engine): the owner's words wait for Resume instead of vanishing. */
function keepRefused(ctx: Ctx, s: Rec, text: string | undefined, by?: By, extra?: Extra): void {
  if (!text?.trim() || by?.from !== 'owner') return
  hold(ctx, s, by, text.trim(), extra)
  s.held![s.held!.length - 1]!.seq = senderSeq(ctx, s, `${SENDER.owner} (queued): ${text.trim().slice(0, NOTE_MAX)}`, by, undefined, extra?.refs)
  s.queuePaused = true
  save(ctx, s, true)
}
/** The continuation, then the messages the dead process may never have seen, each with its sender. */
function withLost(ctx: Ctx, s: Rec, first: string, lost: readonly HeldMsg[]): string {
  if (!lost.length) return first
  const words = lost.map((m) => (m.from === 'bot' ? fromLine(ctx, m, m.text) : m.text)).join('\n\n')
  return first ? `${first}\n\nThis message was on its way when that happened. Answer it unless you already have:\n\n${words}` : words
}
const lostExtra = (ctx: Ctx, s: Rec, lost: readonly HeldMsg[]): Extra | undefined => { const e: Extra = { blocks: lost.flatMap((m) => blocksOf(ctx, s, m)), refs: [], tail: lost.map((m) => m.tail ?? '').join('') }; return e.blocks.length || e.tail ? e : undefined }

/** Every 15 s: flush held messages; when the plugin is off, every live session is stopped. */
/**
 * Stale: no turn running, nothing waiting on the owner (approval, question, plan), nothing queued, background work finished, and no activity (the worker's, the owner's) for the owner's limit
 * (Settings > Coding, default 24 h). The process then exits cleanly and the record is marked `sleepingAt`; it is never deleted, and the next message resumes it (`claude --resume`, one process).
 * A session mid-turn is never stale, however long it runs.
 */
export function suspendIfStale(ctx: Ctx, l: Live, now = clock.now()): boolean {
  const limit = staleMs(ctx)
  const s = l.rec
  if (limit === undefined || !isIdleLive(s) || s.elicit || queuedCount(ctx, s.id) > 0) return false
  if (now - Math.max(l.activeAt ?? 0, s.ownerInputAt ?? 0, s.endedAt ?? 0, s.startedAt ?? 0) < limit) return false
  if (!closeIdle(ctx, s.id)) return false
  s.sleepingAt = now
  setNotice(ctx, s, { kind: 'info', text: 'Sleeping: it wakes when you send a message' })
  save(ctx, s, true)
  ctx.audit.log('claude_code_session_sleeping', s.agentId, { sessionId: s.id, idleMs: limit })
  return true
}

export function tick(ctx: Ctx): void {
  const off = ctx.plugins.isOff('claude-code')
  if (!off && !ctx.settings.get().halted) for (const s of dueLimits(ctx, (id) => livesOf(ctx).has(id) || startBuf.has(id))) void liftKept(ctx, s, false)
  for (const l of [...livesOf(ctx).values()]) {
    if (off) { finish(ctx, l, 'stopped'); shut(l); continue }
    suspendIfStale(ctx, l)
    if (l.pty && l.rec.state === 'idle' && l.rec.held?.length && !ownerTyping(l.rec)) flushQueued(ctx, l) // a Bot message held while the owner was typing goes in once they stop
  }
}

/** Boot: live sessions become idle and not live. Returns each one it recovered and whether it was cut off mid-turn. State only: the facts and the notice come from `recoverAll`. A session whose `claude` runs on another computer is not recovered here: that process is still running, so it is held for `adoptSession`. */
export function recoverSessions(ctx: Ctx): Recovery[] {
  const out: Recovery[] = []
  for (const s of sessions(ctx).list()) {
    if (!s.live) continue
    if (holdForAdoption(ctx, s)) continue
    out.push(settleCutOff(ctx, s))
  }
  return out
}

/** One live record whose process is gone with the server: idle, not live, Resume continues it. */
function settleCutOff(ctx: Ctx, s: Rec, remoteDone = false): Recovery {
  s.live = false
  // A session on another computer has no process of ours to signal: `pid` is never a local pid there. What it left running is stopped through its daemon (it is not taken over: only Claude Code's stream is).
  if (s.remote) { if (s.remoteRun && !remoteDone) ctx.bridge.stopSpawn(s.remoteRun.machineId, s.remoteRun.rid) }
  else if (s.pid && pidAlive(s.pid) && (engineFor(s)?.isProcess(s.pid) ?? env.isClaude(s.pid))) { (engineFor(s)?.kill ?? env.kill)(s.pid); sayLog(ctx, s, `Stopped the ${engineLabel(s)} process left over from before the restart`) }
  delete s.pid
  delete s.remoteRun
  const limited = s.state === 'waiting' && !!s.limitWait // nothing was cut: it waits for its limit, and goes on waiting
  const cut = !limited && (s.state === 'running' || s.state === 'waiting')
  noteCut(ctx, s, 'restart', cut && !!s.sdkSessionId)
  settleTasks(ctx, s, 'stopped')
  if (cut) addEvent(ctx, s.id, { kind: 'status', state: 'idle' }) // the transcript's last word was "running"
  if (cut || s.state === 'idle') s.state = 'idle'
  restoreWaiting(ctx, s)
  delete s.step
  if (limited) keepLimit(ctx, s)
  sayLog(ctx, s, 'Server restarted; Resume continues it')
  intoHeld(s, s.cliQueue ?? []) // handed to the CLI and never taken: its queue died with it
  delete s.cliQueue
  giveBack(s) // handed over just before the end and never answered
  if (s.held?.length) { s.queuePaused = true; sayLog(ctx, s, `${s.held.length} queued message${s.held.length === 1 ? ' is' : 's are'} kept, paused until you resume`) }
  save(ctx, s, true)
  return { rec: s, cut, at: clock.now(), ...(!cut && !limited && awaited(s.cutOff) ? { lost: true as const } : {}) }
}

// ---- a session on another computer outlives this server ----
/** Sessions waiting for their computer to say hello so the running `claude` can be taken over: id -> give up waiting. */
const reconnecting = new Map<string, () => void>()
export const isReconnecting = (id: string): boolean => reconnecting.has(id)
const REMOTE_HOLD_MS = 45_000 // the daemon's own answer to an attach

const remoteHooks = (ctx: Ctx, s: Rec) => ({
  machineId: s.machineId!, authorizedBy: (originOf(s) === 'user' ? 'approval' : 'standing') as 'approval' | 'standing',
  onStderr: (d: string) => { s.stderrTail = tailOf((s.stderrTail ?? '') + d, STDERR_KEEP); termAppend(ctx, s.id, d) },
  onCursor: (off: number) => { if (s.remoteRun) { s.remoteRun.off = off; sessions(ctx).put(s) } }, // durable before the daemon is told it may forget the output
  onLink: (up: boolean) => linkChanged(ctx, s, up),
})
/** A fresh remote process: its id is what a restarted server adopts. */
function trackRemote(ctx: Ctx, s: Rec, p: RemoteProcess): void {
  s.remoteRun = { rid: p.rid, machineId: s.machineId!, off: 0 }
  sessions(ctx).put(s)
}
const RECONNECT = 'Reconnecting to '
/** The link to the computer dropped or came back while its `claude` kept running there: a status line, never a chat row. */
function linkChanged(ctx: Ctx, s: Rec, up: boolean): void {
  if (!up) return setNotice(ctx, s, { kind: 'info', text: `${RECONNECT}${machineLabel(ctx, s.machineId)}…` })
  if (s.notice?.kind === 'info' && s.notice.text.startsWith(RECONNECT)) { clearNotice(s); save(ctx, s, true) }
}

/**
 * Boot: this record's `claude` runs on another computer's daemon and this server only drove it. It is still running there (the daemon keeps it), so nothing is restarted:
 * the session shows "Reconnecting to <computer>", owner words are held, and when the computer says hello the process is taken over (`adoptSession`). True when held.
 */
function holdForAdoption(ctx: Ctx, s: Rec): boolean {
  const r = s.remoteRun
  if (!r || !s.remote || s.machineId !== r.machineId || engineFor(s) || s.engine || ctx.plugins.isOff('claude-code')) return false
  ctx.bridge.holdSpawn(r.machineId, r.rid) // the daemon's hello must not get it killed as an orphan
  startBuf.set(s.id, startingOf(ctx, s.id)) // words sent before this restart, while the last one was still reconnecting
  setNotice(ctx, s, { kind: 'info', text: `${RECONNECT}${machineLabel(ctx, r.machineId)}…` })
  awaitHello(ctx, s)
  return true
}
/** Take the process over at the computer's next hello; a link that drops before the daemon answers just waits for the one after. */
function awaitHello(ctx: Ctx, s: Rec): void {
  const r = s.remoteRun!
  reconnecting.set(s.id, ctx.bridge.onOnline(r.machineId, () => { void adoptSession(ctx, s.id).then((again) => { if (again && reconnecting.has(s.id)) awaitHello(ctx, s); else reconnecting.delete(s.id) }) }))
}

/** The computer is back. Take the process over: re-attach its output at the stored position, then drive it with a new SDK query over that stream. Gone for good: the old resume path, and only then the restart note. */
/** True: the link dropped before the daemon answered, wait for the next hello. */
export async function adoptSession(ctx: Ctx, id: string): Promise<boolean | void> {
  const s = sessions(ctx).get(id)
  const r = s?.remoteRun
  if (!s || !r) return
  const gone = (why: string, kill = true): void => giveUpAdopting(ctx, s, why, kill)
  const seen = ctx.bridge.liveSpawnsOf(r.machineId)
  if (seen && !seen.has(r.rid)) return gone('its process is not running there any more', false)
  let p: RemoteProcess
  try {
    p = adoptRemote(ctx, { ...remoteHooks(ctx, s), rid: r.rid, from: r.off })
    await Promise.race([p.ready, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('no answer')), REMOTE_HOLD_MS + 5000).unref())])
  } catch (e) {
    const m = errMsg(e)
    if (isMachineOfflineText(m) || m === 'no answer') return true // the link dropped again before the daemon answered: the process is still there
    return gone(m, !m.includes(SPAWN_UNKNOWN) && !m.includes(HELPER_RESTARTED))
  }
  if (!reconnecting.has(id)) { try { p.kill('SIGTERM') } catch { /* gone */ } return } // stopped while it attached
  ctx.bridge.releaseSpawn(r.machineId, r.rid)
  clearNotice(s)
  denyWaiting(ctx, s) // an approval card from before the restart: the process asks again through the new query
  try {
    spawn(ctx, s, '', undefined, null, undefined, p)
  } catch (e) { try { p.kill('SIGKILL') } catch { /* gone */ } return gone(errMsg(e)) }
  const l = livesOf(ctx).get(id)
  if (!l) { try { p.kill('SIGKILL') } catch { /* gone */ } return gone(s.error ?? 'the session could not be taken over') }
  l.activeAt = clock.now()
  drainStart(ctx, id)
  if (s.state === 'idle' && s.held?.length) flushQueued(ctx, l) // words sent while it was away go in now; during a turn they wait for its end as always
}

/** The process did not survive (or the machine never answered for it): settle the record like any cut-off session and let the resume path continue it. */
function giveUpAdopting(ctx: Ctx, s: Rec, why: string, kill: boolean): void {
  const r = s.remoteRun
  reconnecting.get(s.id)?.(); reconnecting.delete(s.id)
  if (r) { ctx.bridge.releaseSpawn(r.machineId, r.rid); if (kill) ctx.bridge.stopSpawn(r.machineId, r.rid) } // never a second claude beside one that may still run
  const held = startBuf.get(s.id) ?? []
  startBuf.delete(s.id)
  keepStarting(ctx, s.id, undefined)
  if (held.length) (s.held ??= []).push(...held)
  if (s.notice?.kind === 'info' && s.notice.text.startsWith(RECONNECT)) delete s.notice
  log.warn('claude-code', `[claude-code] session ${s.id}: not taken over (${why}); resuming it`)
  const job = settleCutOff(ctx, s, true) // the stop above already went out (or the process is gone there)
  void measureRecovered(ctx, [job]) // facts, then the restart note and an automatic resume if a turn was cut
}

/** The owner stopped a session that is waiting for its computer: the process (if it is still there) is told to stop whenever the computer is next in touch. */
function stopReconnecting(ctx: Ctx, s: Rec): void {
  const r = s.remoteRun
  reconnecting.get(s.id)?.(); reconnecting.delete(s.id)
  if (r) { ctx.bridge.releaseSpawn(r.machineId, r.rid); ctx.bridge.stopSpawn(r.machineId, r.rid) }
  startBuf.delete(s.id)
  keepStarting(ctx, s.id, undefined)
  delete s.remoteRun
  clearNotice(s)
  s.live = false
  s.endedAt = clock.now()
  delete s.step
  denyWaiting(ctx, s)
  setState(ctx, s, 'stopped')
}

/** Old record -> the same stored phase a new one gets: facts from git (if the folder is still there), a finished merge job read as merged locally. Non-destructive: never touches worktrees, branches or events. */
async function migrateOne(ctx: Ctx, s: Rec): Promise<void> {
  const merged = s.merge?.state === 'merged' || s.merge?.state === 'pushed'
  const cur = await measure(ctx, s, true, true)
  if (merged) cur.result = { ...(cur.result ?? { at: clock.now() }), mergedLocally: true }
  save(ctx, cur, true)
}

/** What boot still has to measure: sessions cut off mid-turn (facts + the restart notice) and old records with no phase. */
export interface Recovery { rec: Rec; cut: boolean; old?: boolean; /** When boot settled it. */ at?: number; /** Idle, but waiting for background work that died with the server. */ lost?: true }
/** Sessions this boot brings back itself (the recovery plugin leaves them alone). */
const recovering = new Set<string>()
export const isRecovering = (id: string): boolean => recovering.has(id)

/** Boot, local and instant (no git, no network): live sessions become idle, and the sessions that still need facts are returned for `measureRecovered`. */
export function recoverQuick(ctx: Ctx): Recovery[] {
  for (const s of sessions(ctx).list()) if (!s.live && settleTasks(ctx, s, 'stopped')) save(ctx, s, true) // the old process is gone, and its background agents with it (a live record is settled below, once what it lost is noted)
  for (const s of sessions(ctx).list()) { // nothing stays queued across a restart (only startSession's await sets it): a ghost would hold its worktree forever, so it settles like a cut-off session
    if (s.state === 'queued' && !s.live) { s.state = 'idle'; sayLog(ctx, s, 'Server restarted; Resume continues it'); save(ctx, s, true) }
    const from = s.continuedFrom && sessions(ctx).get(s.continuedFrom.sessionId) // continueOn writes continuedOn on the old record after the new one started: a crash between leaves it missing
    if (from && !from.continuedOn) { from.continuedOn = { sessionId: s.id, engine: s.engine ?? 'claude-code', title: s.title.slice(0, 120), at: s.createdAt }; save(ctx, from, true) }
  }
  for (const s of sessions(ctx).list()) if (s.startMode === 'skip' && config(ctx).defaultMode !== 'skip') { s.startMode = 'act'; save(ctx, s, true); note(ctx, s, 'Full access was turned off when Tabs restarted; this session is on Auto. Pick Full access again to turn it back on.') } // Full access outlives a restart only while it is the owner's standing default
  const jobs: Recovery[] = recoverSessions(ctx)
  for (const j of jobs) recovering.add(j.rec.id)
  for (const s of recoverStarting(ctx, isReconnecting)) save(ctx, s, true)
  const seen = new Set(jobs.map((j) => j.rec.id))
  for (const s of sessions(ctx).list()) if (!s.phase && !seen.has(s.id)) jobs.push({ rec: s, cut: false, old: true }) // a record with a phase is never re-measured
  return jobs
}

const AUTO_RESUME_GAP_MS = 10 * 60_000
/** Why a session a restart cut does not go on by itself, for its transcript row. Undefined = it does. */
function heldBack(ctx: Ctx, s: Rec): string | undefined {
  if (s.waiting) return 'it waits for your answer'
  if (!s.sdkSessionId && !lostWords(s).length) return 'Resume starts it over from its first brief'
  if (!mayAuto(ctx)) return 'Resume continues it'
  if (clock.now() - (s.autoResumedAt ?? 0) < AUTO_RESUME_GAP_MS) return 'it was cut off twice in 10 minutes, so it waits for Resume'
  return undefined
}
/** A session a restart cut mid-turn, or whose awaited background work died with the server, continues by its engine session id. Not when `heldBack` says so, or resume refuses (memory, folder busy). True when it went out. */
async function autoResume(ctx: Ctx, s: Rec, cut = true, since = Infinity): Promise<boolean> {
  const cur = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id) ?? s
  if (startBuf.has(cur.id) || (livesOf(ctx).get(cur.id)?.rec.turnAt ?? -1) > since) return true // the owner was faster
  const why = heldBack(ctx, cur)
  if (cut) restartRow(ctx, cur, why ?? 'continuing where it left off')
  else workRow(ctx, cur)
  if (why) return false
  try {
    cur.autoResumedAt = clock.now(); save(ctx, cur, true)
    if (await resume(ctx, cur.id, cut ? 'The server restarted. Continue where you left off.' : 'The server restarted, and background work you were waiting for was stopped with it.', undefined, undefined, { from: 'system', quiet: true })) { restartRow(ctx, cur, 'not continued, memory is low. Resume continues it'); return false } // a confirm card: not unattended
  } catch (e) { restartRow(ctx, cur, `not continued (${errMsg(e).slice(0, 200)})`); return false }
  if (!cut) return true
  if ((liveRec(ctx, cur.id) ?? sessions(ctx).get(cur.id))?.notice?.kind === 'offline') return true // its computer is away: it waits and goes on by itself, so nothing was "resumed" yet
  const line = `${engineLabel(cur)} was cut off by a server restart on "${cur.title.replace(/\s+/g, ' ').trim().slice(0, 200)}" and was resumed where it left off.`
  for (const b of new Set([cur.agentId, ...(cur.bots ?? [])])) { try { postInstead(ctx, b, line) } catch { /* no transcript (tests) */ } }
  return true
}

/** After boot: facts, phase and the restart notice (never a model turn). Four at a time, each git call has its own timeout (facts.ts). Never throws. */
export async function measureRecovered(ctx: Ctx, jobs: Recovery[]): Promise<void> {
  const q = [...jobs]
  await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => {
    for (let j = q.shift(); j; j = q.shift()) {
      try {
        if (!sessions(ctx).get(j.rec.id)) continue // deleted since boot: do not resurrect it
        if (j.old) await migrateOne(ctx, j.rec)
        else { const cur = await measure(ctx, j.rec, true, true); if (j.lost) await autoResume(ctx, cur, false, j.at); else if (j.cut && !(await autoResume(ctx, cur, true, j.at))) deliver(ctx, cur, 'was interrupted by a server restart') } // deliver never throws
      } catch { /* one bad record must not stop the rest */ }
    }
  }))
}

/** Both steps in a row (tests, scripts). The plugin runs the first in `migrate` and the second after boot. Idempotent. */
export const recoverAll = async (ctx: Ctx): Promise<void> => measureRecovered(ctx, recoverQuick(ctx))

/** Every 15 s: judge each mid-turn session by its hooks, `claude agents` and its transcript; close finished ones, surface terminal prompts, fail silent or over-long ones. Never answers a prompt. */
export async function watch(ctx: Ctx): Promise<void> {
  const ls = [...livesOf(ctx).values()].filter((l) => l.rec.state === 'running' || l.rec.state === 'waiting')
  if (!ls.length) return
  const agents = ls.some((l) => l.rec.sdkSessionId && !engineFor(l.rec)) ? await watchEnv.agents(ctx, [...new Set(ls.filter((l) => !engineFor(l.rec)).map((l) => { try { return profileEnv(ctx, l.rec)?.CLAUDE_CONFIG_DIR } catch { return undefined } }))]) : undefined // `claude agents` and Claude transcripts know nothing of another engine's sessions
  for (const l of ls) {
    try {
      const s = l.rec
      if (l.done || (s.state !== 'running' && s.state !== 'waiting')) continue
      if (l.respawn && s.notice?.kind === 'offline') continue // waiting for a computer is not a silent worker
      const now = clock.now()
      const sid = engineFor(s) ? undefined : s.sdkSessionId
      const agent = sid ? agents?.get(sid) : undefined
      const asking = !!s.waiting || !!pendingAsks.get(s)?.length
      if (l.blocked && agents && agent !== 'blocked' && !asking) { delete l.blocked; delete s.step; setState(ctx, s, 'running') }
      const v = judge({ state: s.state, asking, turnAt: s.turnAt ?? l.activeAt ?? now, activeAt: l.activeAt ?? s.turnAt ?? now, toolSince: l.toolSince, agent, transcript: sid ? watchEnv.transcript(sid, claudeConfigRoot(ctx, s, os.homedir())) : undefined }, now)
      if (v.kind === 'done') turnEnded(ctx, l, v.text)
      else if (v.kind === 'waiting') {
        if (l.blocked) continue
        l.blocked = true
        s.step = 'Needs you: answer in the terminal'
        setState(ctx, s, 'waiting')
        env.report(ctx, s, 'is waiting for the owner to answer in its terminal')
      }
    } catch (e) { log.error('claude-code', '[claude-code] watch failed:', { extra: errMsg(e) }) }
  }
}
