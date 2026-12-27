import crypto from 'node:crypto'
import { engineLabel, type Autonomy, type CodeAskNote, type CodeWaiting } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { alwaysHuman, classify as autoClassify, deterministicIntent, EXPIRED_REASON, mergeHit, ownerTexts, repoDeleteHit, skipFloor, skipSource, type SkipFloor } from '../../gateapi.js'
import { FORGE_VALUE_FLAGS, PLAIN_WRAPPERS, peel, SHELL_NAMES, WRAPPERS } from '../../destructive.js'
import { cap, HttpError, uid } from '../../util.js'
import { redactSecrets } from '../../redact.js'
import type { Target } from '../../tools/types.js'
import type { WidgetType } from '../types.js'
import { collectAnswers, parseQuestions, type Questions } from '../core/widgets.js'
import { ntfyNotifier } from '../notify/push.js'
import { acceptsEdit, isFileEdit, autoAllowed, cardDetail, editsAllowed, dangerous, detailOf, outsideSandbox, parseSteps, segments, steps, surfaceFor, targetFor, words } from './perms.js'
import { QUICK_SURE } from '../../decisions.js'
import { getSites } from '../web/gate.js'
import { brief, classify, judgeTool, localCheck, outbound, policyEnv, policyInput, touchesOwnerData, withProfileVars, webLeak, type Judged } from './policy.js'
import { HALTED, liveRec, note, pendingAsks, resume, save, setState, steer } from './runner.js'
import { engineFor } from './engines.js'
import { isAgentMcpCall, isWtRead, isWtWrite, isBrowserCall, isMediaCall, isRenameCall, isSecretCall, isOrchRead, isOrchWrite } from './browsermcp.js'
import { modeLevel, ownerWords, skipOn } from './startmode.js'
import { takeReply } from './declinereply.js'
import { dropPlan, holdPlan, subWords, takeEdit, takeReason } from './plan.js'
import { ownWorktree, shipAllowed } from './ship.js'
import { wholeCommandShown } from '@boathouse/protocol'
import { answerFileIds, answerFileTail, saidOf, type Given, type Said } from './answerfiles.js'
import { addEvent, briefOf, config, events, repoOf, sessions, type Rec } from './store.js'

/** One verdict for the SDK's `canUseTool` and the TUI's PermissionRequest hook. */
export type Verdict = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string }
type By = 'owner' | 'bot' | 'rule' | 'session' | 'timeout' | 'restart'

/** What the model said about one call, for the audit row and the owner's card. */
interface ModelNote extends Judged { by: 'quick-check' | 'model' }
const attempt = async <T>(f: () => Promise<T>): Promise<T | undefined> => { try { return await f() } catch { return undefined } } // a model failure = ask the owner
const botName = (ctx: Ctx, rec: Rec): string => ctx.agents.get(rec.agentId)?.name ?? 'Tabs'
const model = (m: ModelNote): Record<string, unknown> => ({ model: { by: m.by, decision: m.decision, reason: m.reason.slice(0, 160), confidence: m.confidence } })

const audit = (ctx: Ctx, rec: Rec, toolName: string, decision: 'allow' | 'deny', decidedBy: By, reason: string, extra: Record<string, unknown> = {}): void =>
  void ctx.audit.log('claude_code_decision', rec.agentId, { sessionId: rec.id, toolName, decision, decidedBy, reason: reason.slice(0, 300), ...extra })

// ---- session allow list ----
const MULTI = new Set(['git', 'pnpm', 'npm', 'yarn', 'npx', 'docker', 'cargo', 'go', 'gh', 'glab', 'tea', 'az', 'make', 'swift', 'xcodebuild', 'kubectl', 'terraform'])
const FORGE_CLI = new Set(['glab', 'tea', 'az'])
/** Programs an Always-allow is never remembered for: shells, eval and every wrapper that is not transparent (sudo, doas, exec, xargs, busybox, xcrun). Transparent wrappers (env, nice, timeout...) are peeled and the program inside is what is remembered. */
const OPAQUE = new Set([...SHELL_NAMES, 'eval', 'ssh', ...Object.keys(WRAPPERS).filter((k) => !PLAIN_WRAPPERS.has(k))])
/**
 * What "Always allow for this session" remembers: the tool name, or for Bash `Bash:<program>` / `Bash:<program> <subcommand>` per segment.
 * ponytail: segment-level prefixes only, not a shell parser. Substitutions, redirects, wrappers (sh -c, sudo, env, xargs) and a lone & are
 * never remembered (empty list). Upgrade to destructive.parse argv matching if the ceiling bites.
 */
export function allowKeys(toolName: string, input: Record<string, unknown>): string[] {
  if (toolName === 'ExitPlanMode' || toolName === 'AskUserQuestion' || toolName.startsWith('mcp__acp__')) return [] // an ACP agent names its own tools: its label is not a thing to trust for the rest of the session
  if (toolName !== 'Bash') return [toolName]
  const cmd = typeof input.command === 'string' ? input.command : ''
  if (!cmd.trim() || /\$\(|`|>|<\(|(^|[^&])&([^&]|$)/.test(cmd)) return []
  const keys: string[] = []
  for (const seg of segments(cmd)) {
    const p = peel(words(seg), PLAIN_WRAPPERS) // a path spelling or capital letters change nothing: /usr/bin/Nice is nice
    const w = p.rest
    if (p.unsure || p.noExec || !w[0] || OPAQUE.has(w[0].replace(/^.*\//, '').toLowerCase())) return []
    // the forge CLIs remember the action (`glab mr create`, `tea pulls create`, `az repos pr create`), so an always on one command never covers `glab variable set`, `az rest` or `tea login`
    const rest = w.slice(1).filter((x, k, all) => !x.startsWith('-') && !FORGE_VALUE_FLAGS.has(all[k - 1] ?? '')) // `tea pulls --repo create merge 3` is pulls merge, not pulls create
    const subs = MULTI.has(w[0]) ? rest.slice(0, FORGE_CLI.has(w[0]) ? (w[0] === 'az' ? 3 : 2) : 1) : []
    keys.push(`Bash:${w[0]}${subs.length ? ` ${subs.join(' ')}` : ''}`)
  }
  return keys
}

/** Same tool + same input = same key. */
export const callKey = (toolName: string, input: Record<string, unknown>): string => crypto.createHash('sha256').update(`${toolName}\0${JSON.stringify(input)}`).digest('hex').slice(0, 32)
const ended = (rec: Rec): boolean => rec.state === 'stopped' || rec.state === 'failed'
/** A bot-answered card: remembered so it closes (no more override) once the session ends. */
function trackDecided(rec: Rec, entryId: string): void { rec.decidedCards = [...(rec.decidedCards ?? []), entryId].slice(-20) }

// ---- pending asks ----
/** Pending asks per session, oldest first: two parallel prompts must both resolve before the state returns to running. */
function wait(ctx: Ctx, rec: Rec, w: CodeWaiting): void {
  pendingAsks.set(rec, [...(pendingAsks.get(rec) ?? []), w])
  rec.waiting = w
  rec.step = 'Waiting for your approval'
  setState(ctx, rec, 'waiting')
}
function unwait(ctx: Ctx, rec: Rec, w: CodeWaiting, aborted: boolean): void {
  const left = (pendingAsks.get(rec) ?? []).filter((a) => a !== w)
  pendingAsks.set(rec, left)
  if (aborted || rec.state !== 'waiting') return
  if (left.length) (rec.waiting = left[left.length - 1], save(ctx, rec, true))
  else (delete rec.waiting, rec.step === 'Waiting for your approval' && (rec.step = 'Thinking'), setState(ctx, rec, 'running'))
}
/** `id` (approvals) lets the phone push be cleared when the item is handled. The inbox item is published right after onAsk; if it is gone a tick later the approval already settled, so don't buzz for it. */
const push = (ctx: Ctx, rec: Rec, title: string, message: string, click: string, id?: string): void =>
  void Promise.resolve().then(() => (id?.startsWith('approval:') && !ctx.gate.isPending(id.slice(9)) ? 'sent' as const : ntfyNotifier.push(ctx, rec.agentId, { title, message, urgent: true, click, evenQuiet: true, ...(id ? { id } : {}) }))).then((r) => {
    // An approval already has its own inbox row (core approvals); a question lives only in chat, so a failed push must not make it silent.
    if (r === 'failed' && !id?.startsWith('approval:')) ctx.inbox.publish({ id: `push-failed:${click}`.slice(0, 200), pluginId: 'claude-code', agentId: rec.agentId, kind: 'info', title, summary: `${message}. The phone notification failed, so check here.`, href: click.replace('boathouse://', ''), actionable: false })
  }).catch(() => {})

type Qs = { question?: string; options?: { label?: string }[]; multiSelect?: boolean }[]
/** The level a session runs at: the mode the owner picked when they started it (New tab), else the global one. */
const levelOf = (ctx: Ctx, rec: Rec): Autonomy => modeLevel(rec) ?? ctx.settings.get().autonomy
const autoOn = (ctx: Ctx, level: Autonomy = ctx.settings.get().autonomy): boolean => config(ctx).permissions.agentDecides && level !== 'careful'
// ---- AskUserQuestion: a durable card, answered from chat, the session view, or iOS ----
interface QData extends Questions { sessionId: string; resume?: { toolName: string; title: string; key?: string }; /** The Bot answered for the owner: the card stays so they can override (answer) or Keep. */ decided?: { by: 'bot'; answers: string[]; reason: string } }
type Reply = { answers: string[]; given: Given[] } | { dismissed: true }
/** entryId -> settle. No entry = nothing is waiting in this process (server restarted): the action resumes the session instead. */
const waiters = new Map<string, (r: Reply) => void>()
const ASK_NOTE = { answered: 'Answered', dismissed: 'Dismissed', timeout: 'No answer in time' } as const
/** A note about a question card, with the card's own data on it: the tab folds these into one row. */
const askNote = (ctx: Ctx, rec: Rec, ask: CodeAskNote, text: string, said?: Said): void =>
  void addEvent(ctx, rec.id, { kind: 'note', text, ask: { ...ask, ...(said ? { answers: said.answers } : {}) }, ...(said?.attachments.length ? { attachments: said.attachments } : {}) })

/** How much of a question its card and its notes keep. */
const CARD_Q = 300, NOTE_Q = 2000
/** A card's questions once the call that asked them is gone (a restart), from the card's note, else the card. undefined = that copy was cut, or may have been: the card trims what it cut. */
function askedAs(ctx: Ctx, sid: string, entryId: string, d: Questions): (string | undefined)[] {
  const long = (s: string, max: number): boolean => s.length > max - 20
  const noted = d.questions.some((q) => long(q.question, CARD_Q)) ? events(ctx, sid, 0, Infinity).flatMap((e) => (e.kind === 'note' && e.ask?.id === entryId ? [e.ask.questions] : []))[0] : undefined
  return d.questions.map((q, i) => { const n = noted?.[i], s = n ?? q.question; return long(s, n === undefined ? CARD_Q : NOTE_Q) ? undefined : s })
}

async function askQuestions(ctx: Ctx, rec: Rec, t: Target, input: Record<string, unknown>, signal: AbortSignal, call?: string): Promise<Verdict> {
  const qs = (Array.isArray(input.questions) ? input.questions : []) as { question?: string; header?: string; options?: { label?: string }[]; multiSelect?: boolean }[]
  let data: QData
  try {
    data = {
      sessionId: rec.id,
      ...parseQuestions({
        title: `Claude Code: ${qs[0]?.header || qs[0]?.question || 'question'}`.slice(0, 200),
        questions: qs.map((q, i) => ({ id: `q${i + 1}`, header: q.header?.slice(0, 24) || undefined, question: String(q.question ?? '').slice(0, CARD_Q), multi: q.multiSelect === true, options: (q.options ?? []).map((o, k) => ({ id: `o${k + 1}`, label: String(o.label ?? '').slice(0, 80) })) })),
      }, 4),
    }
  } catch { return { behavior: 'deny', message: 'Tabs could not show those questions. Ask the owner in plain text instead.' } }
  const fallback = `${data.title}: ${data.questions.map((q) => q.question).join(' / ')}`.slice(0, 600)
  // Only the owner answers a question: the Bot's model never does, whatever its autonomy.
  const e = ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.questions', data, fallback, state: 'active' })
  const w: CodeWaiting = { kind: 'question', entryId: e.entryId, title: data.title }
  wait(ctx, rec, w)
  const about = { id: e.entryId, ...(call ? { call } : {}), questions: qs.map((q) => String(q.question ?? '').slice(0, NOTE_Q)) }
  askNote(ctx, rec, { ...about, state: 'waiting' }, `Waiting for your answer: ${data.title}`)
  push(ctx, rec, 'Claude Code has a question', `${data.title} needs your answer`, `boathouse://chat/${t.tAgentId}?entry=${e.entryId}`)
  const unattended = rec.source !== 'user'
  let timer: NodeJS.Timeout | undefined
  let off = (): void => {}
  const r = await new Promise<Reply | 'timeout' | 'abort'>((resolve) => {
    waiters.set(e.entryId, resolve)
    if (unattended) timer = setTimeout(() => resolve('timeout'), ctx.gate.ttlMs)
    const onAbort = (): void => resolve('abort')
    off = () => signal.removeEventListener('abort', onAbort)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  clearTimeout(timer)
  off()
  waiters.delete(e.entryId)
  unwait(ctx, rec, w, signal.aborted)
  if (typeof r === 'object' && 'answers' in r) {
    audit(ctx, rec, 'AskUserQuestion', 'allow', 'owner', 'answered')
    askNote(ctx, rec, { ...about, state: 'answered' }, ASK_NOTE.answered, saidOf(ctx, rec.id, r.given.map((g, i) => ({ ...g, question: String(qs[i]?.question ?? '') })))) // the call's whole question, not the card's cut one
    return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(qs.map((q, i) => [String(q.question ?? ''), r.answers[i] ?? ''])) } }
  }
  const end = r === 'timeout' ? 'timeout' : 'dismissed', why = r === 'abort' ? 'Cancelled' : ASK_NOTE[end]
  ctx.tx.update(e.entryId, { state: 'done', note: why })
  audit(ctx, rec, 'AskUserQuestion', 'deny', r === 'timeout' ? 'timeout' : 'owner', why)
  if (r !== 'abort') askNote(ctx, rec, { ...about, state: end }, why) // an engine that logs no call has no result to say it; an interrupted turn says so itself
  return { behavior: 'deny', message: r === 'timeout' ? 'No answer in time; make a reasonable assumption and say so' : r === 'abort' ? 'Cancelled' : 'The owner dismissed the question without answering; make a reasonable assumption and say so' }
}

// ---- the Bot's Skip permissions ----
/** approvalId -> the call behind a pending card, so turning Skip on can approve it. */
const pending = new Map<string, { rec: Rec; toolName: string; input: Record<string, unknown>; skip?: boolean; /** Asked on behalf of a third-party view: Skip never waives it. */ view?: true }>()
/**
 * The owner's Skip permissions on the Bot that owns this session (any source): everything but rule denies and the floors (sends, payments,
 * vault); force pushes, hard resets and adopted (imported) sessions are approved. Deletes, host actions, MCP tools and a tainted session's calls are waived (Skip waives taint). WebFetch/WebSearch are 'outbound' by surface but are not sends, so only names/commands count.
 */
function skipAllows(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>): boolean {
  if (toolName === 'ExitPlanMode') return false // a plan is only ever accepted by the owner: ask() and approveSkipped share this one eligibility
  if (!skipSource(rec.source) || !skipOn(ctx, rec)) return false // force push, hard reset and imported sessions: Skip approves them
  const pi = policyInput(ctx, rec, toolName, input)
  return classify(pi).r !== 'deny' && !webLeak(pi, getSites(ctx)) && !skipFloor(`claude_code.${toolName}`, input, { skip: true, secret: touchesOwnerData(ctx, withProfileVars(ctx, rec, input), rec.privateHome, rec.cwd) })
}
/** Skip was just turned on: approve this Bot's pending cards that now qualify. */
export function approveSkipped(ctx: Ctx, agentId: string, sessionId?: string): void {
  if (ctx.settings.get().halted) return // F1: Stop all approves nothing
  for (const [id, e] of pending) {
    if (e.view || e.rec.agentId !== agentId || (sessionId && e.rec.id !== sessionId) || !skipAllows(ctx, e.rec, e.toolName, e.input)) continue
    e.skip = true
    audit(ctx, e.rec, e.toolName, 'allow', 'rule', 'skip permissions')
    note(ctx, e.rec, `Skip permissions: approved ${e.toolName}`)
    ctx.gate.settle(id, 'allow-once')
  }
}

/** F1: Stop all denies every card waiting on the owner (ask reports HALTED once the gate returns). */
export function denyPendingHalted(ctx: Ctx): number {
  const ids = [...pending.keys()]
  for (const id of ids) ctx.gate.cancel(id, 'Tabs is stopped')
  return ids.length
}

// ---- the one entry point ----
/**
 * Decide one prompt of a Claude Code session: AskUserQuestion -> the Bot's model (high autonomy) or a question card; rule denies; session allow
 * list and config rules (never for dangerous calls); the Bot's autonomy (quick check, main model); then the owner's approval card.
 * Every decision is audited as `claude_code_decision`.
 */
export async function ask(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>, signal: AbortSignal, o: { title?: string; displayName?: string; /** The SDK call that raised this ask. */ toolUseId?: string; /** Set when a subagent raised this ask (its name when known). */ sub?: { name?: string }; /** The host's own handler is deciding (browsermcp): the early hand-off to it below does not apply. */ host?: true; /** A floor hit found before asking (bypassfloor.ts): the card is raised whatever Skip, a saved allow or the model would say. */ floor?: SkipFloor; /** The call comes from a third-party MCP app view, not from the Bot: Skip, the session allow list and the Bot's quick check never waive it. */ view?: true } = {}): Promise<Verdict> {
  const t = targetFor(ctx, rec)
  if (!t) return { behavior: 'deny', message: 'The Bot that owns this session no longer exists' }
  if (ctx.settings.get().halted) { // F1: Stop all denies everything, questions included, and creates no card
    note(ctx, rec, `Denied: ${toolName} (Tabs is stopped)`)
    return (audit(ctx, rec, toolName, 'deny', 'rule', 'Tabs is stopped'), { behavior: 'deny', message: HALTED })
  }
  if (toolName === 'AskUserQuestion') return askQuestions(ctx, rec, t, input, signal, o.toolUseId)
  if (isOrchRead(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', 'read-only tool of this session\'s own host'), { behavior: 'allow', updatedInput: input }) // list_engines, task_status: no card, only while this session's own host is up
  if (!o.host && isOrchWrite(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', 'handed to the host handler, which asks the owner itself'), { behavior: 'allow', updatedInput: input }) // one card, not two: the host decides every write that reaches it, whoever calls it (a shell holding the bearer included)
  if (isWtRead(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', "worktree_list and worktree_status: read-only git facts of this session's own repo"), { behavior: 'allow', updatedInput: input })
  if (!o.host && isWtWrite(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', 'handed to the worktree handler, which asks the owner itself'), { behavior: 'allow', updatedInput: input })
  if (isMediaCall(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', "send_to_owner: shows the owner a file from the session's own folder; its handler checks the path and the type"), { behavior: 'allow', updatedInput: input })
  if (isRenameCall(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', "rename_session: renames this session's own title; its handler validates it and keeps a recent owner name"), { behavior: 'allow', updatedInput: input })
  if (isSecretCall(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', "request_secret: handed to its handler, which shows the owner a private card"), { behavior: 'allow', updatedInput: input })
  if (isAgentMcpCall(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', 'handed to the MCP server handler, which asks the owner on a card for every change'), { behavior: 'allow', updatedInput: input })
  if (isBrowserCall(ctx, rec, toolName)) return (audit(ctx, rec, toolName, 'allow', 'rule', 'handed to the browser handler, which asks the owner itself'), { behavior: 'allow', updatedInput: input }) // one card, not two: browsermcp's handler runs the real gate on this call (only while this session's own host is up)
  const perms = config(ctx).permissions
  const plan = toolName === 'ExitPlanMode'
  const outside = outsideSandbox(input) // Codex may run this outside its sandbox: a floor, like a force push
  const risky = dangerous(toolName, input) || !!outside
  const keys0 = risky || o.floor || o.view || engineFor(rec)?.enforcesAsk === false ? [] : allowKeys(toolName, input) // an engine that does not enforce asking never earns a standing "always allow"
  const pi = policyInput(ctx, rec, toolName, input), rule = classify(pi)
  const scrub = (s: string): string => ctx.vault?.scrubAll?.(s) ?? s
  let judgeIntent: string | undefined
  const given = (): string | undefined => (typeof input.description === 'string' && input.description.trim() ? `Bot says: ${redactSecrets(scrub(input.description.trim()))}`.slice(0, 160) : judgeIntent) // the worker's own words, marked as such (approvalTitle never headlines them)
  const intentOf = (): string => given() ?? (typeof input.command === 'string' ? (parseSteps(input.command).complex ? 'Run a complex command' : deterministicIntent(toolName, { ...input, command: steps(input.command).join(' && ') })) : deterministicIntent(toolName, input))
  const said = (): string => { const b = brief(rec.cwd, toolName, input); return b === 'Working' ? intentOf() : `${intentOf()} (${b})` } // a tool with no step phrase has no detail to add
  const allow = (by: By, reason: string, extra: Record<string, unknown> = {}): Verdict => (audit(ctx, rec, toolName, 'allow', by, reason, extra), { behavior: 'allow', updatedInput: input })
  if (rule.r === 'deny') { // a rule deny is final: no escalation, no model
    note(ctx, rec, `Auto-denied: ${said()} — ${rule.why}`)
    return (audit(ctx, rec, toolName, 'deny', 'rule', rule.why), { behavior: 'deny', message: `Auto-denied: ${rule.why}` })
  }
  if (!risky && !o.floor && !rec.tainted && (rule.r === 'allow' || !!rule.out) && (typeof input.command !== 'string' || redactSecrets(input.command) === input.command) && shipAllowed(rec, toolName, input, (part) => classify(policyInput(ctx, rec, toolName, { command: part })).r)) return (note(ctx, rec, redactSecrets(`Approved at start: ${intentOf()} (${brief(rec.cwd, toolName, { ...input, command: redactSecrets(String(input.command ?? '')) })})`)), allow('rule', 'approved at start: push task branch / open PR')) // the owner's start card said it may push its own branch and open a PR; nothing else
  const { _outsideSandbox: _m, ...unmarked } = input
  const ck = callKey(toolName, unmarked) // the sandbox marker is not part of the key: a resumed thread re-asks the same command with a different one
  if (!plan && !outside && rec.once?.includes(ck)) { // a marked call never rides an earlier approval: it is asked every time // the owner approved this exact call on the post-restart resume card
    rec.once = rec.once.filter((k) => k !== ck)
    save(ctx, rec)
    return allow('owner', 'approved on the resume card')
  }
  if (!o.view && !o.floor && skipAllows(ctx, rec, toolName, input)) return (note(ctx, rec, `Skip permissions: ${said()}`), allow('rule', 'skip permissions'))
  const leak = webLeak(pi, getSites(ctx)) // a WebFetch/WebSearch that could carry data out in the URL/query gets a card, tainted or not (a page read earlier may be what asks for it)
  const noAuto = !!rec.tainted && (toolName === 'Bash' || leak)
  // The session's "Always allow" keys name a program (Bash:cat), not what it touches: a rule ask (secrets, .git, hooks, an env prefix) and a tainted call are neither covered by the list nor offered it.
  const keys = noAuto || rule.r === 'ask' ? [] : keys0
  const level = levelOf(ctx, rec)
  const never = risky || (toolName.startsWith('mcp__') && !isOrchWrite(ctx, rec, toolName)) // MCP tools are unknown; Tabs' own orchestration tools (this session's host only) take the level's normal path
    || alwaysHuman(surfaceFor(toolName) === 'outbound' ? 'outbound' : 'box_shell', `claude_code.${toolName}`, input) // same sends/pays/deletes/destructive rule as the main gate (host_* is the normal CC surface, so not applied)
    || (!!rec.tainted && outbound(pi)) || leak
  if (!risky && !plan && !o.view && !o.floor) { // a plan is only ever accepted by the owner: no allow list, edits mode or session rule applies (nor to a call a third-party view asked for)
    if (keys.length && keys.every((k) => rec.allow?.includes(k))) return allow('session', 'allowed for this session')
    // Auto is now the default, so a rule 'ask' (secrets, .git, hooks) is never waved through by it. E16: the Coding-config skipPermissions field is ignored; only the Bot's own Skip (skipAllows above) waives prompts.
    const supervised = rec.startMode === 'ask' && isFileEdit(toolName) // the owner picked Supervised: no standing setting accepts an edit for them
    if (!noAuto && !supervised && rule.r !== 'ask' && (!['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName) || ownWorktree(rec) || rec.scratch) && autoAllowed(perms, rec.cwd, toolName, input)) return allow('rule', 'allowed by the Coding permissions')
    if (!noAuto && !supervised && editsAllowed(rec, repoOf(ctx, rec.repoId), toolName, input)) return allow('rule', 'allowed: file edit in the task worktree (repo mode edits)')
    if (!noAuto && rule.r !== 'ask' && rec.startMode === 'edits' && acceptsEdit(rec, toolName, input)) return allow('rule', 'allowed: file edit (Auto-accept edits)')
    if (!noAuto && rec.engine === 'codex' && toolName === 'Bash' && autoOn(ctx, levelOf(ctx, rec)) && localCheck(pi) === 'read') return allow('rule', 'allowed: read-only command') // Claude Code's own CLI waves these through before it asks us; Codex asks for every command
  }
  // The Bot's autonomy: careful = the model never decides; balanced = a quick check on simple calls and the main model on read-only closer-look calls (localCheck); high = the main model, and closer-look calls (rule ask, tainted Bash, long input) auto-approve only when it is >= 0.9 sure AND localCheck agrees. Never-auto calls always get the card (with the suggestion).
  const hard = never || rule.r === 'ask' || noAuto || (JSON.stringify(input) ?? '').length > 1500 // the model only sees the first 1500 chars of the input
  let m: ModelNote | undefined
  // E2: shell and network calls get the same classifier as Approvals before the agent may auto-allow them; unsure or no key = the owner's card.
  const screened = !o.floor && !plan && autoOn(ctx, level) && ( !['Bash', 'WebFetch', 'WebSearch'].includes(toolName) || (await autoClassify(ctx, { toolName: `claude_code.${toolName}`, surface: surfaceFor(toolName), input: typeof input.command === 'string' && 'description' in input ? Object.fromEntries(Object.entries(input).filter(([k]) => k !== 'description')) : input, ownerMessages: rec.origin === 'user' ? ownerWords(ctx, rec) : rec.source === 'user' ? ownerTexts(ctx, rec.agentId, 3) : [], flags: rec.tainted ? ['tainted-turn'] : [], ...(rec.source !== 'user' ? { unattended: true, task: briefOf(rec.prompt), taskAuthor: rec.origin === 'user' ? 'owner' as const : 'bot' as const } : {}), agentId: rec.agentId })).verdict === 'allow')
  if (screened) {
    const done = (by: By, reason: string, extra: Record<string, unknown> = {}): Verdict => (note(ctx, rec, `Auto-approved by ${botName(ctx, rec)}: ${said()} — ${reason}`), allow(by, reason, extra))
    if (rule.r === 'allow' && !noAuto && !risky && !plan) return done('rule', rule.why)
    else {
      const agent = ctx.agents.get(rec.agentId)
      const hit = !hard && agent ? ctx.gate.chatRuleHit(`${agent.id}:${agent.currentSessionId}`, agent.id, `claude_code.${toolName}`, input, surfaceFor(toolName), rec.cwd) : undefined
      if (hit) return done('rule', `Always-approved in this chat: ${hit.label}`)
      if (!hard) {
        const p = await attempt(() => policyEnv.quick(ctx, 'Is this tool call read-only or clearly inside the coding task, local and reversible?', JSON.stringify({ task: rec.title, cwd: rec.cwd, tool: toolName, input: cap(JSON.stringify(input) ?? '', 1500), rule: rule.why }), { agentId: rec.agentId, source: 'cc-approval' }))
        if (typeof p === 'number') m = { by: 'quick-check', decision: p >= QUICK_SURE ? 'allow' : 'ask', reason: `${Math.round(p * 100)}% sure it is read-only or in-task`, confidence: p }
      }
      const local = hard && !never ? localCheck(pi) : undefined, closer = level === 'high' ? local : local === 'read' ? local : undefined // balanced: read-only only
      if ((level === 'high' || closer) && m?.decision !== 'allow') { // best effort for risky calls: a recommendation for the card
        const j = await attempt(() => judgeTool(ctx, rec, pi, rule.why))
        if (j) m = { by: 'model', ...j }
      }
      if (!hard && m?.decision === 'allow' && (m.by === 'quick-check' || m.confidence >= 0.95)) return done('bot', m.reason, model(m))
      if (closer && m?.by === 'model' && m.decision === 'allow' && m.confidence >= 0.9) return done('bot', m.reason, model(m))
    }
  }
  const label = o.displayName ?? toolName
  const who = o.sub ? `${engineLabel(rec)} (${subWords(o.sub)})` : engineLabel(rec)
  const heading = plan ? `${who}: approve plan` : `${who}: ${label}${risky ? (outside ? (outside === 'asked' ? ' (outside the sandbox)' : ' (sandbox unconfirmed)') : mergeHit(typeof input.command === 'string' ? input.command : '') ? ' (merge: the owner decides)' : repoDeleteHit(typeof input.command === 'string' ? input.command : '') ? ' (delete repository: the owner decides)' : ' (force-push/hard reset)') : ''}`
  let asked = false
  let mine: CodeWaiting | undefined
  let pid = ''
  const fullDetail = plan && typeof input.plan === 'string' ? input.plan : cardDetail(rec.cwd, toolName, input)
  const rawCommand = plan && typeof input.plan === 'string' ? input.plan : detailOf(toolName, input) // what the owner approves, without the derived `In <dir>` and `Steps:` lines
  const detailCut = rawCommand.length > 4096 || fullDetail.length > 4096 // the gate's cap below keeps head and tail; this flag, not the text, tells the card
  const g = await ctx.gate.ask({
    t, surface: surfaceFor(toolName), toolName: `claude_code.${toolName}`, toolUseId: uid(), toolEntryId: uid(), // no tool entry: the approval card is the card
    input, intent: intentOf(), summary: scrub((plan ? 'Approve the plan' : o.title ?? (/(Enter|Exit)Worktree$/.test(label) ? intentOf() : label)).slice(0, 300)), detail: scrub(plan && typeof input.plan === 'string' ? cap(input.plan, 4096) : cap(cardDetail(rec.cwd, toolName, input), 4096)), title: heading, strict: true, secret: touchesOwnerData(ctx, input, rec.privateHome, rec.cwd), ...(outside && !skipOn(ctx, rec) ? { floor: 'force-push' as const } : {}), // Auto and an always-allow surface never waive it; the owner's Skip does
    ...(o.floor ? { floor: o.floor } : {}),
    ...(keys.length ? { remember: 'Always allow for this session' } : {}), // a taint-floor card never offers it: one tap would whitelist e.g. Bash:curl for the whole tainted session
    card: { folded: true, command: scrub(cap(rawCommand, 4096)), ...(rec.title ? { context: scrub(rec.title).slice(0, 120) } : {}), open: { label: 'Open session', kind: 'code', ref: rec.id, ...(rec.title ? { title: scrub(rec.title).slice(0, 120) } : {}) }, ...(detailCut ? { detailCut: true } : {}), ...(m?.by === 'model' ? { model: { decision: m.decision, reason: m.reason, by: m.by } } : {}) }, // the session card answers it: one place, not three
    chatRule: !plan && !risky && !o.floor && !noAuto && !['ask', 'deny'].includes(rule.r), folder: rec.cwd,
    ...(plan || o.view ? { skip: false } : rec.startMode ? { skip: skipOn(ctx, rec) } : {}), // Skip never accepts a plan; for a session with a picked mode the Bot's live Skip beats it (the gate reads the Bot's switch itself for the rest), and Skip waives everything but sends, payments and secrets
    ...(plan && typeof input.plan === 'string' ? { deviceGuard: () => (wholeCommandShown({ command: input.plan as string, toolName }) ? undefined : 'This plan is too long for a phone to show whole. Open the plan on your Mac to accept it.') } : {}), // a paired phone accepts only a plan it can show whole
    signal, source: rec.source, ...(rec.source === 'user' ? { noExpiry: true } : {}), // the owner's session waits for them however long no device is open
    onAsk: (approvalId) => {
      asked = true
      pending.set(pid = approvalId, { rec, toolName, input, ...(o.view ? { view: true as const } : {}) })
      if (plan && typeof input.plan === 'string') holdPlan(approvalId, input.plan)
      mine = { kind: 'approval', approvalId, title: heading, toolName, ...(plan && o.toolUseId ? { toolUseId: o.toolUseId } : {}), key: ck, detail: scrub(cardDetail(rec.cwd, toolName, input)).slice(0, 1000), command: scrub(rawCommand).slice(0, 1000), ...(rawCommand.length > 1000 ? { detailCut: true as const } : {}), ...(keys.length ? { canAlways: true } : {}) }
      wait(ctx, rec, mine)
      note(ctx, rec, plan ? 'Waiting for approval: plan' : `Waiting for approval: ${toolName}${o.sub ? ` (${subWords(o.sub)})` : ''}`)
      push(ctx, rec, plan ? `${who} plan needs approval` : `${who} needs approval`, plan ? `${heading} needs your approval` : `${who}: ${given() ?? label} needs your approval`, `boathouse://chat/${rec.agentId}`, `approval:${approvalId}`)
    },
  })
  if (mine) unwait(ctx, rec, mine, signal.aborted)
  const viaSkip = pending.get(pid)?.skip
  pending.delete(pid)
  const editedPlan = plan ? takeEdit(pid) : undefined, rejectedWhy = plan ? takeReason(pid) : undefined // read once, whatever way the ask ended
  if (plan) dropPlan(pid)
  const reply = takeReply(pid)
  if (ctx.settings.get().halted) { // F1: Stop all hit while the card waited (denied by it, or an owner click raced it): never allow, say why
    note(ctx, rec, `Denied: ${toolName} (Tabs is stopped)`)
    return (audit(ctx, rec, toolName, 'deny', 'rule', 'Tabs is stopped'), { behavior: 'deny', message: HALTED })
  }
  if (!g.ok && !g.steered && signal.aborted) { // the CLI withdrew the request (the owner steered or interrupted the turn): nothing was denied
    note(ctx, rec, `Cancelled: ${toolName} (superseded before you answered)`)
    audit(ctx, rec, toolName, 'deny', 'rule', 'superseded: the turn was interrupted before an answer')
    return { behavior: 'deny', message: 'Cancelled' }
  }
  if (g.ok && viaSkip) return { behavior: 'allow', updatedInput: g.input ?? input }
  if (g.ok) {
    const edited = editedPlan // the owner's edited plan: the call runs with it, and the agent is told through it
    const changed = edited !== undefined && edited !== (typeof input.plan === 'string' ? input.plan.replace(/\r\n/g, '\n').trim() : '')
    if (g.always && g.ownerAlways) (rec.allow = [...new Set([...(rec.allow ?? []), ...keys])], save(ctx, rec))
    if (asked && rec.live) note(ctx, rec, plan ? (changed ? 'Plan edited and accepted' : 'Plan accepted') : `Approved: ${toolName}${g.always && g.ownerAlways ? ' (always for this session)' : ''}`)
    audit(ctx, rec, toolName, 'allow', 'owner', g.always && g.ownerAlways ? 'always for this session' : 'approved', { ...(m ? model(m) : {}), ...(changed ? { editedPlan: true } : {}) })
    return { behavior: 'allow', updatedInput: changed ? { ...input, plan: edited } : g.input ?? input }
  }
  const why = rejectedWhy
  if (reply !== undefined && !plan) { // the owner typed instead of clicking: a decline that says what to do
    note(ctx, rec, `Declined: ${toolName} (you replied)`)
    audit(ctx, rec, toolName, 'deny', 'owner', 'declined with a reply')
    return { behavior: 'deny', message: `The owner declined this and replied: ${reply}` }
  }
  if (plan && !g.steered) { // a plan nobody accepted leaves the agent in plan mode: it revises or asks, it never starts
    const expired = g.reason === EXPIRED_REASON
    note(ctx, rec, expired ? 'Plan not answered in time, so it was not accepted' : `Plan rejected${why ? `: ${why}` : ''}`.slice(0, 300))
    audit(ctx, rec, toolName, 'deny', expired ? 'timeout' : 'owner', why ?? g.reason, m ? model(m) : {})
    return { behavior: 'deny', message: expired ? 'The owner did not answer the plan in time. Stay in plan mode and do not start; say what you are waiting for.' : `The owner rejected the plan${why ? `: ${why}` : ''}. Stay in plan mode: revise the plan or ask what to change, and do not start implementing.` }
  }
  note(ctx, rec, g.steered ? `Skipped: ${toolName} (you steered)` : `Denied: ${toolName}`)
  audit(ctx, rec, toolName, 'deny', g.reason === EXPIRED_REASON ? 'timeout' : 'owner', g.reason, m ? model(m) : {})
  return { behavior: 'deny', message: g.steered ? 'The owner replied in chat instead; ask again if it still matters' : `The owner declined: ${g.reason}` }
}

// ---- the card's actions, and what happens when nothing is waiting any more (restart) ----
const live = (ctx: Ctx, id: string): Rec => {
  const rec = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!rec) throw new HttpError(404, 'That session is gone')
  return rec
}
/** Nobody is awaiting the answer (the server restarted): tell the session what the owner decided, starting it again if it is not live. */
async function relay(ctx: Ctx, rec: Rec, entryId: string, toolName: string, decision: 'allow' | 'deny', prompt: string, why = 'answered after a restart'): Promise<void> {
  if (rec.waiting?.entryId === entryId) { delete rec.waiting; save(ctx, rec, true) }
  audit(ctx, rec, toolName, decision, 'owner', why, why === 'answered after a restart' ? { restart: true } : {})
  if (liveRec(ctx, rec.id)) return steer(ctx, rec.id, prompt, 'now', undefined, undefined, { from: 'system', quiet: true })
  const r = await resume(ctx, rec.id, prompt, undefined, undefined, { from: 'system', quiet: true })
  if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Answer again once memory is free.`)
}

export const questionsWidget: WidgetType = {
  parse(v) {
    const d = v as Partial<QData>
    if (typeof d?.sessionId !== 'string') throw new Error('Invalid question card')
    const r = d.resume
    const dec = d.decided
    return { ...parseQuestions(v, 4), sessionId: d.sessionId, ...(dec && Array.isArray(dec.answers) ? { decided: { by: 'bot', answers: dec.answers.map((x) => String(x).slice(0, 300)).slice(0, 4), reason: String(dec.reason ?? '').slice(0, 200) } } : {}), ...(r && typeof r.toolName === 'string' ? { resume: { toolName: r.toolName.slice(0, 100), title: String(r.title).slice(0, 200), ...(typeof r.key === 'string' ? { key: r.key.slice(0, 64) } : {}) } } : {}) } satisfies QData
  },
  actions: {
    answer: {
      input: { answers: { type: 'string', max: 12_000 } },
      async run(ctx, w, input) {
        const d = w.body.data as QData
        const rows = collectAnswers(d, input)
        const files = answerFileIds(input.answers) // files the owner attached to an answer ride in its words
        const plain = rows.map((a) => [...a.labels, ...(a.other ? [a.other] : [])].join(', '))
        const text = rows.map((a, i) => plain[i] + (files[a.q.id] ? answerFileTail(ctx, d.sessionId, files[a.q.id]!) : ''))
        const given = rows.map((a, i): Given => ({ text: plain[i]!, files: files[a.q.id] }))
        const f = waiters.get(w.entryId)
        if (f) f({ answers: text, given })
        else {
          const rec = live(ctx, d.sessionId)
          if (d.decided && ended(rec)) throw new HttpError(409, 'That session has ended, so this answer can no longer be changed')
          if (d.decided) await relay(ctx, rec, w.entryId, 'AskUserQuestion', 'allow', `The owner overrode your auto-answer: ${rows.map((a, i) => `${a.q.question}: ${text[i]}`).join('; ')}. Adjust what you did.`, 'overrode the auto-answer')
          else if (d.resume) {
            const again = rows[0]?.ids.includes('again') === true
            if (again && d.resume.toolName !== 'ExitPlanMode') { // a command the card could not show whole: the agent asks again and gets a full card
              await relay(ctx, rec, w.entryId, d.resume.toolName, 'deny', `Tabs restarted while "${d.resume.title}" waited for the owner. Ask for it again if it still matters.`)
              return { state: 'done', note: 'Asked to run it again' }
            }
            if (d.resume.toolName === 'ExitPlanMode') { // never an approval: deny, or ask for the plan again
              await relay(ctx, rec, w.entryId, 'ExitPlanMode', 'deny', again ? 'Tabs restarted while your plan waited for the owner. Propose the plan again with ExitPlanMode.' : `The owner denied the plan "${d.resume.title}". Stay in plan mode: revise it or ask what to change.`)
              return { state: 'done', note: again ? 'Asked to propose it again' : 'Denied' }
            }
            const ok = rows[0]?.ids.includes('approve') === true
            if (ok && d.resume.key) rec.once = [...new Set([...(rec.once ?? []), d.resume.key])].slice(-20), save(ctx, rec) // the retried identical call is allowed without a new prompt
            await relay(ctx, rec, w.entryId, d.resume.toolName, ok ? 'allow' : 'deny', ok ? `The owner approved "${d.resume.title}" while Tabs was restarting. Run it now and continue where you stopped.` : `The owner denied "${d.resume.title}". Continue without it, or ask again if it still matters.`)
          } else await relay(ctx, rec, w.entryId, 'AskUserQuestion', 'allow', `The owner answered your questions while Tabs was restarting:\n${rows.map((a, i) => `${a.q.question}: ${text[i]}`).join('\n')}\nContinue with these answers.`)
          if (!d.resume) { const asked = askedAs(ctx, d.sessionId, w.entryId, d); askNote(ctx, rec, { id: w.entryId, state: 'answered', questions: d.questions.map((q) => q.question) }, ASK_NOTE.answered, saidOf(ctx, d.sessionId, given.map((g, i) => ({ ...g, question: asked[i] })))) }
        }
        return { state: 'done', note: [...new Set(plain)].join(' / ').replace(/\s+/g, ' ').slice(0, 200) }
      },
    },
    dismiss: {
      async run(ctx, w) {
        const d = w.body.data as QData
        const f = waiters.get(w.entryId)
        if (f) f({ dismissed: true })
        else {
          if (d.decided) return { state: 'done', note: 'Kept' }
          const rec = live(ctx, d.sessionId)
          if (rec.waiting?.entryId === w.entryId) { delete rec.waiting; save(ctx, rec, true) }
          audit(ctx, rec, d.resume?.toolName ?? 'AskUserQuestion', 'deny', 'owner', 'dismissed after a restart', { restart: true })
          if (!d.resume) askNote(ctx, rec, { id: w.entryId, state: 'dismissed', questions: d.questions.map((q) => q.question) }, ASK_NOTE.dismissed)
        }
        return { state: 'done', note: 'Dismissed' }
      },
    },
  },
}

/** The resume card's question (300 chars max): a shell command is shown from the stored command itself (not detail line 2, which is only its first line), with a visible marker when it is cut. */
export function resumeQuestion(w: { title: string; toolName?: string; detail?: string; command?: string }): string {
  const lines = (w.detail ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const body = w.toolName === 'Bash' && (w.command || lines.length > 1) ? (w.command ?? lines[1]!).trim() : `${w.title}${w.detail ? `: ${w.detail}` : ''}`
  return body.length <= 300 ? body : `${body.slice(0, 235)} … [command cut: ${body.length - 235} more characters, see the session]`.slice(0, 300)
}
/** Approve and continue is offered only for a one-line command the card shows whole; anything else can only be denied or asked again. */
export const resumeApprovable = (w: { command?: string; detail?: string; detailCut?: boolean; toolName?: string }): boolean => wholeCommandShown(w) && !/\n/.test((w.command ?? '').trim()) && (w.toolName !== 'Bash' || !!w.command)

/** Boot: a session that was waiting on an approval card gets a resume card (the in-memory waiter died with the process). Question and resume cards are durable as they are. */
export function restoreWaiting(ctx: Ctx, rec: Rec): void {
  const w = rec.waiting
  if (!w) return
  const a = ctx.agents.get(rec.agentId)
  if (w.kind === 'question' || w.kind === 'resume') return
  delete rec.waiting
  if (!a || (!w.approvalId && !w.title)) return
  try {
    const plan = w.toolName === 'ExitPlanMode' // a plan is never approved from a resume card: it cannot show it whole, and it carries no once-key
    const approvable = !plan && resumeApprovable(w)
    const data: QData = {
      title: `Before Tabs restarted, ${w.title.replace(/^Claude Code: /, '')} was waiting for you`.slice(0, 200), sessionId: rec.id,
      questions: [{ id: 'decision', question: plan ? 'A plan was waiting for you. It cannot be accepted from here. Deny it, or have the agent propose it again to read in full.' : resumeQuestion(w), options: plan ? [{ id: 'deny', label: 'Deny' }, { id: 'again', label: 'Ask it to propose the plan again' }] : !approvable ? [{ id: 'deny', label: 'Deny' }, { id: 'again', label: 'Cannot be shown whole: ask it again' }] : [{ id: 'approve', label: 'Approve and continue' }, { id: 'deny', label: 'Deny' }], multi: false }],
      resume: { toolName: w.toolName ?? 'tool', title: w.title.replace(/^Claude Code: /, ''), ...(w.key && approvable ? { key: w.key } : {}) },
    }
    const e = ctx.tx.add(a.id, a.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.questions', data, fallback: `${data.title}. Approve to continue, or deny.`.slice(0, 600), state: 'active' })
    rec.waiting = { kind: 'resume', entryId: e.entryId, title: w.title, toolName: w.toolName }
  } catch { /* the card is a courtesy: boot must not fail */ }
}

// ---- a card another module of this plugin raises for a session (browsermcp.ts) ----
/** The session shows it as its waiting approval (the tab and the chat card answer it, Stop and a restart settle it), like an engine ask. Returns the cleanup to run when the gate answers. */
export function trackSessionCard(ctx: Ctx, rec: Rec, w: { approvalId: string; title: string; toolName: string; detail: string }): (aborted: boolean) => void {
  const mine: CodeWaiting = { kind: 'approval', approvalId: w.approvalId, title: w.title, toolName: w.toolName, detail: w.detail.slice(0, 1000), command: w.detail.slice(0, 1000), key: callKey(w.toolName, { approvalId: w.approvalId }) }
  wait(ctx, rec, mine)
  note(ctx, rec, `Waiting for approval: ${w.toolName}`)
  return (aborted) => unwait(ctx, rec, mine, aborted)
}
