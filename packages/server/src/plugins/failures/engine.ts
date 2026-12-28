// The life of a failure: recorded once, retried only when the owner switched that on and it is safe, shown to the owner, reminded at growing gaps, and closed for good when it is fixed, dismissed or cancelled.
import { stripNoReply, type Entry, type InboxAction, type InboxPublish, type Task } from '@tabs/protocol'
import type { Msg } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { wakeFailed, wakeLimitedUntil, wakeRuns } from '../../errors.js'
import { clean } from '../../inbox.js'
import { log } from '../../log.js'
import { redactSecrets } from '../../redact.js'
import { EMPTY_REPLY, PARTIAL_FAILED, STEP_CUT } from '../../transcript.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { clear as clearPush, push } from '../notify/push.js'
import { diagnoseTask, diagnosisOf, type Diagnosis } from './classify.js'
import { cardId, CODING, ID, isLive, issues, liveIssues, pushId, taskId, type Issue } from './store.js'

/** All timings. Retries are few and spaced further apart each time; reminders too, and they end. */
export const POLICY = {
  /** Wait before automatic retry 1, 2, 3 of a turn whose model call failed. No fourth. */
  turnRetryMs: [30_000, 2 * 60_000, 10 * 60_000],
  /** The same for a coding session whose provider kept failing (its runner already tried at short gaps). */
  codingRetryMs: [2 * 60_000, 10 * 60_000, 30 * 60_000],
  /** A planned retry that could not start within this long of its time (the Bot was busy, the app was off) is dropped: the owner may have moved on. */
  staleMs: 30 * 60_000,
  /** A job's Bot is woken with the failure: it gets this long before the owner gets a card. */
  taskGraceMs: 10 * 60_000,
  /** Reminders after the first card. After the last one the card stays, without more reminders. */
  followUpMs: [3600_000, 4 * 3600_000, 24 * 3600_000, 72 * 3600_000],
  snoozeMs: { snooze: 3600_000, 'snooze-day': 24 * 3600_000 } as Record<string, number>,
  /** Closed issues are kept this long (the list shows what was fixed), then deleted. */
  keepClosedMs: 7 * 86_400_000,
}

type PushMsg = { title?: string; message: string; click?: string; id?: string }
/** What the coding plugin says about a session (its `sessionState`). */
export interface CodeState { state: string; gone: boolean; handedOn: boolean; handedTo?: string; startError?: string; stopped: boolean; driven: boolean; bots: string[]; notes: boolean }
/** Test seams: the clock, the phone push, and the coding plugin (asked through `ctx.plugins.call`, so its runner runs with its own ctx and checks). */
export const env = {
  now: (): number => Date.now(),
  push: (ctx: Ctx, agentId: string, m: PushMsg): Promise<unknown> => push(ctx, agentId, m),
  clearPush: (ctx: Ctx, id: string): Promise<unknown> => clearPush(ctx, id),
  codeSession: (ctx: Ctx, id: string): Promise<CodeState | undefined> => ctx.plugins.call<CodeState | undefined>('claude-code', 'sessionState', id),
  /** Throws, with the reason in plain words, when the session may not be carried on. */
  resumeSession: (ctx: Ctx, id: string, by?: 'owner'): Promise<unknown> => ctx.plugins.call('claude-code', 'continueSession', id, by),
}

/** Settings > General > Background work. Off unless the owner turned it on: a retry spends model time while nobody is watching. */
export const AUTO_RETRY = 'autoRetry'
export const autoOn = (ctx: Ctx): boolean => ctx.settings.pluginSetting(ID, AUTO_RETRY) === true

export interface Failure {
  id: string
  agentId: string
  kind: Issue['kind']
  subject: string
  diag: Diagnosis
  message: string
  /** Identity of this one failure: the same event again is not a second failure. */
  eventId: string
  code?: string
  /** How long the owner's card waits (someone else is already dealing with it). */
  grace?: number
  /** It is about a new message of the owner's: what stopped the retries of an older one does not hold for it. */
  fresh?: boolean
  extra?: Partial<Pick<Issue, 'sessionId' | 'own' | 'source' | 'history' | 'unanswered' | 'messageId' | 'scripted' | 'asked' | 'taskId' | 'taskTitle' | 'redo' | 'sources' | 'ref'>>
}

const snoozed = (i: Issue, now: number): boolean => i.snoozedUntil !== undefined && now < i.snoozedUntil
const retryDelays = (i: Issue): number[] => (i.kind === 'turn' ? POLICY.turnRetryMs : i.kind === 'coding' ? POLICY.codingRetryMs : [])
/** A turn can be run again only as the exact unanswered message that failed, in the Bot's own chat. */
const turnRunnable = (i: Issue): boolean => i.kind === 'turn' && !!i.own && !!i.unanswered && i.history !== undefined && !!i.sessionId

/**
 * May Tabs run it again with nobody asking? Only with the owner's switch on, only a passing provider failure, only where the model call is all that is repeated
 * (a turn's unanswered message, a coding session's continue), never after a Stop, under Stop all or "Ask first", never a message from another Bot (its hop count
 * is lost, so two Bots could keep each other going), and never a background job: that may have sent or changed something.
 */
export function mayAuto(ctx: Ctx, i: Issue): boolean {
  if (!autoOn(ctx) || i.noAuto || i.retryRule !== 'auto' || i.retries >= retryDelays(i).length) return false
  const s = ctx.settings.get(), bot = ctx.agents.get(i.agentId)
  if (!bot || s.halted || s.autonomy === 'careful' || bot.autonomy === 'careful' || ctx.settings.askFirstFor(bot)) return false
  if (i.kind === 'turn') return i.source !== 'agent' && turnRunnable(i) && wakeRuns(ctx, i.agentId, 'task') && !wakeLimitedUntil(ctx, i.agentId, 'task')
  return i.kind === 'coding' && !!i.ref
}

/** The owner's Try again: allowed wherever running it again repeats nothing, and never for a denial, a refusal or a Bot that was going in circles. */
export function ownerCanRetry(i: Issue): boolean {
  if (i.retryRule === 'never') return false
  return i.kind === 'turn' ? turnRunnable(i) : i.kind === 'coding' ? !!i.ref : !!i.redo && !!i.taskId
}

function plan(ctx: Ctx, i: Issue, now: number, grace: number): void {
  if (mayAuto(ctx, i)) { i.retryAt = now + retryDelays(i)[i.retries]!; return }
  delete i.retryAt
  if (!i.notifiedAt) i.notifyAt = Math.min(i.notifyAt ?? Infinity, now + grace)
}

/** Counts a failure. The same event twice is one failure; a failure of something already open adds to it instead of opening a second issue. */
export function record(ctx: Ctx, f: Failure, now = env.now()): Issue {
  const coll = issues(ctx)
  const cur = coll.get(f.id)
  const prev = cur && isLive(cur) ? cur : undefined // a closed one that fails again is a new problem
  if (prev?.status === 'open' && prev.seen.includes(f.eventId)) return prev
  const d = f.diag
  const i: Issue = {
    id: f.id, agentId: f.agentId, kind: f.kind, status: 'open', subject: clean(redactSecrets(f.subject), 140),
    cause: d.cause, label: d.label, why: d.why, next: d.next, retryRule: d.retry, ...(d.navigate ? { navigate: d.navigate } : {}), ...(f.code ? { code: f.code } : {}),
    message: clean(redactSecrets(f.message), 300),
    failures: (prev?.failures ?? 0) + 1, retries: prev?.retries ?? 0, seen: [...(prev?.seen ?? []), f.eventId].slice(-20),
    firstAt: prev?.firstAt ?? now, lastAt: now, followUps: prev?.followUps ?? 0,
    ...(prev?.noAuto && !f.fresh ? { noAuto: true } : {}), ...(prev?.notifyAt !== undefined ? { notifyAt: prev.notifyAt } : {}), ...(prev?.notifiedAt !== undefined ? { notifiedAt: prev.notifiedAt } : {}),
    ...(prev?.followUpAt !== undefined ? { followUpAt: prev.followUpAt } : {}), ...(prev?.snoozedUntil !== undefined ? { snoozedUntil: prev.snoozedUntil } : {}),
    ...(prev?.joined ? { joined: true } : {}), ...(prev?.notes ? { notes: true } : {}),
    ...f.extra,
  }
  plan(ctx, i, now, f.grace ?? 0)
  coll.put(i)
  if (i.notifiedAt && !snoozed(i, now)) publish(ctx, i) // the open card shows the new count; no second push
  return i
}

export const titleOf = (i: Issue): string => `${i.subject} failed: ${i.label}`
/** Cause, count and next step, in Tabs' own words only: no name, title, output or error text. */
function wordsOf(i: Issue): string {
  const count = i.failures === 1 ? 'Failed once' : `Failed ${i.failures} times`
  const auto = i.retries ? ` (${i.retries} automatic ${i.retries === 1 ? 'retry' : 'retries'})` : ''
  const next = i.retryAt ? `Tabs tries again at ${new Date(i.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
    : i.retryRule === 'auto' && ownerCanRetry(i) ? `${i.retries ? 'Tabs stopped retrying by itself.' : i.next} Try again when you are ready.`
      : i.replied && i.retryRule !== 'never' && !ownerCanRetry(i) ? 'Check the last reply. Send the message again if it was not answered.' // it may have been: asking for it twice could do it twice
        : i.retryRule === 'auto' ? 'Send the message again when you are ready.'
          : i.kind === 'turn' && i.retryRule === 'owner' && !ownerCanRetry(i) ? `${i.next} To try again, send the message again.` : i.next
  return `${i.followUps ? 'Still not resolved. ' : ''}${i.why} ${count}${auto}. ${next}`
}
export function summaryOf(i: Issue): string {
  const detail = (i.cause === 'exit' || i.cause === 'unknown' || i.cause === 'provider') && i.message && i.message !== i.why ? ` Last report: ${i.message.slice(0, 90)}` : ''
  return `${wordsOf(i)}${detail}`
}

const PUSH_TITLE: Record<Issue['kind'], string> = { turn: 'A reply failed', task: 'A background job failed', coding: 'A coding session failed' }
/** The phone push. Push topics can be read by anyone who knows them, so it says what kind of thing failed and why, never which one and never what it printed: the card has that. */
export const pushOf = (i: Issue): PushMsg => ({ title: PUSH_TITLE[i.kind], message: wordsOf(i), click: `boathouse://chat/${i.agentId}`, id: pushId(i.id) })
/** The coding plugin already pushed that the session failed, so only the reminders are ours, and only when the owner wants to hear about failed sessions. */
const pushes = (i: Issue, reminder: boolean): boolean => i.kind !== 'coding' || (reminder && !!i.notes)

function actionsOf(i: Issue): InboxAction[] {
  return [
    ...(ownerCanRetry(i) ? [{ id: 'retry', label: 'Try again', style: 'primary' as const, ...(i.kind === 'coding' ? { ownerOnly: true } : {}) }] : []), // starting a coding session again is the home device's, as its Resume button is
    ...(i.kind === 'task' || i.joined ? [{ id: 'investigate', label: 'Have the Bot look into it' }] : []),
    ...(i.navigate ? [{ id: 'fix', label: 'Open Settings', navigate: i.navigate }] : []),
    { id: 'snooze', label: 'Remind me in 1 hour' }, { id: 'snooze-day', label: 'Remind me tomorrow' }, { id: 'dismiss', label: 'Dismiss' },
  ]
}

/** The card for an issue. One id per issue, so publishing again updates it; a new reminder number posts it afresh. */
export const cardOf = (ctx: Ctx, i: Issue): InboxPublish => ({
  id: cardId(i.id), pluginId: ID, agentId: i.agentId, kind: 'info', title: titleOf(i), summary: summaryOf(i), href: `chat/${i.agentId}`, actionable: true,
  revision: String(i.followUps), actions: actionsOf(i), createdAt: i.firstAt,
})

function publish(ctx: Ctx, i: Issue): void {
  try { ctx.inbox.publish(cardOf(ctx, i)) } catch (e) { log.warn('failures', `[failures] card not posted: ${errMsg(e)}`) }
}

/** The first card or a reminder. The issue is saved first: a crash before the card or the push loses one reminder, it never sends one twice. */
function notify(ctx: Ctx, i: Issue, now: number, reminder: boolean): void {
  if (reminder) i.followUps++
  i.notifiedAt ??= now
  delete i.notifyAt
  delete i.snoozedUntil
  const gap = POLICY.followUpMs[i.followUps]
  if (gap === undefined) delete i.followUpAt
  else i.followUpAt = now + gap
  issues(ctx).put(i)
  publish(ctx, i)
  if (pushes(i, reminder)) try { void env.push(ctx, i.agentId, pushOf(i)).catch(() => {}) } catch { /* no push set up */ }
}

function close(ctx: Ctx, i: Issue, status: 'resolved' | 'dismissed' | 'cancelled', note: string, now: number, carded = false): void {
  const told = i.notifiedAt !== undefined
  i.status = status
  i.closedAt = now
  i.note = note
  delete i.retryAt; delete i.notifyAt; delete i.followUpAt; delete i.snoozedUntil
  issues(ctx).put(i)
  if (!carded) try { ctx.inbox.retract(cardId(i.id), note) } catch { /* no card */ }
  if (told) try { void env.clearPush(ctx, pushId(i.id)).catch(() => {}) } catch { /* no push set up */ }
  ctx.audit.log('failure_closed', i.agentId, { id: i.id, status, failures: i.failures, retries: i.retries })
}
export const resolve = (ctx: Ctx, i: Issue, note = 'Resolved', now = env.now()): void => { if (isLive(i)) close(ctx, i, 'resolved', note, now) }
/** Cancelled work is final: no retry, no card, no reminder. Only a new failure of a new run opens a new issue. */
export const cancel = (ctx: Ctx, i: Issue, note = 'Stopped', now = env.now()): void => { if (isLive(i)) close(ctx, i, 'cancelled', note, now) }

/** It is running again (whoever started it): quiet until it ends one way or the other. */
export function running(ctx: Ctx, i: Issue, now = env.now()): void {
  i.status = 'retrying'
  i.retryStartedAt = now
  delete i.retryAt
  issues(ctx).put(i)
}

/** Back to the owner, who still sees it and can try again. `final`: Tabs stops retrying it by itself. */
function giveUp(ctx: Ctx, i: Issue, now: number, final = true): void {
  if (final) i.noAuto = true
  i.status = 'open'
  delete i.retryAt
  if (!i.notifiedAt) i.notifyAt = now
  issues(ctx).put(i)
  if (i.notifiedAt && !snoozed(i, now)) publish(ctx, i) // their Try again closed the card
}

/** A coding session failed again without a report: its start itself failed (the folder or the account is gone). Counted like any other failure, with what the session says now, and Tabs leaves it. */
function failedAtStart(ctx: Ctx, i: Issue, error: string, now: number): void {
  const { sessionId, taskId, taskTitle, redo, sources, ref } = i
  issues(ctx).put({ ...i, noAuto: true })
  record(ctx, { id: i.id, agentId: i.agentId, kind: i.kind, subject: i.subject, diag: diagnoseTask(error, undefined, 'coding'), message: error, eventId: `start:${i.retryStartedAt}`, extra: { sessionId, taskId, taskTitle, redo, sources, ref } }, now)
}

/** The owner used the job's one Retry since it failed: its Bot was asked to start it again. */
export const triedAgain = (ctx: Ctx, i: Issue): number | undefined => (i.kind === 'task' && i.taskId ? ctx.tasks.get(i.taskId)?.retriedAt : undefined)
/** Is this job a run of what `i` is about? A worker gets a new handle each time, so after Try again it is known by its name. */
function isRunOf(ctx: Ctx, i: Issue, t: Task): boolean {
  if (i.id === taskId(t) || i.taskId === t.id) return true
  const at = triedAgain(ctx, i)
  return at !== undefined && t.startedAt >= at && t.title === i.taskTitle && t.kind === ctx.tasks.get(i.taskId!)?.kind
}
/** The open issue a job's event belongs to: its own, else the one whose Try again started it. */
export function jobIssue(ctx: Ctx, t: Task): Issue | undefined {
  const mine = liveIssues(ctx).filter((i) => i.agentId === t.agentId && isRunOf(ctx, i, t))
  return mine.find((i) => i.id === taskId(t)) ?? mine[0]
}

/** Stop all / Stop this Bot: every pending automatic retry is dropped. The issues stay visible. Returns how many retries were dropped. */
export function dropRetries(ctx: Ctx, agentId?: string, now = env.now()): number {
  let n = 0
  for (const i of liveIssues(ctx)) {
    if ((agentId && i.agentId !== agentId) || i.noAuto) continue
    i.noAuto = true
    if (i.retryAt !== undefined) { n++; delete i.retryAt; if (!i.notifiedAt) i.notifyAt = now }
    issues(ctx).put(i)
  }
  return n
}

/** The chat's entry of a message the owner sent (typed, or written for them by a plugin). A wake, a reaction and another Bot's message have none. */
export function ownerEntry(ctx: Ctx, id?: string): Pick<Entry, 'seq'> & { scripted: boolean } | undefined {
  const e = id ? ctx.tx.get(id) : undefined
  return e?.body.kind === 'user_message' && e.body.initiator === 'user' && !e.body.from ? { seq: e.seq, scripted: !!e.body.scripted } : undefined
}
/** Is this a message of the owner's whose answer settles the one that failed? A plugin's words for the owner settle only such words. */
export function settledBy(ctx: Ctx, asked: NonNullable<Issue['asked']>, id?: string): boolean {
  const m = ownerEntry(ctx, id)
  return !!m && m.seq >= asked.after && (!m.scripted || !!asked.scripted)
}

const blocks = (m: Msg) => (Array.isArray(m.content) ? m.content : [{ type: 'text' as const, text: m.content }])
/** It calls a tool. */
const calls = (m: Msg): boolean => blocks(m).some((b) => b.type === 'tool_use')
/** The loop's own note that a message stops part way: the owner's Send now cut it, or the connection dropped. */
const isCut = (text: string): boolean => text === STEP_CUT || text === PARTIAL_FAILED
/** The Bot's message that ends a turn: not a step that calls a tool, nor one that was cut (the turn went on after it). */
const isReply = (m: Msg): boolean => m.role === 'assistant' && !calls(m) && !blocks(m).some((b) => b.type === 'text' && isCut(b.text))
/** The text blocks with something in them that the Bot wrote, not the loop. None: the model came back with nothing, which is not the same as a NO_REPLY it wrote on purpose. */
const words = (m: Msg): string[] => blocks(m).flatMap((b) => (b.type === 'text' && b.text.trim() && b.text.trim() !== EMPTY_REPLY && !isCut(b.text) ? [b.text] : []))
/** Words for the owner, not just NO_REPLY. */
const says = (m: Msg): boolean => words(m).some((w) => !!stripNoReply(w).trim())
/** The turn ended on a question card, which is the reply: the loop takes silence after it as right too (`ToolDef.awaitsOwner`). */
function asks(ctx: Ctx, msgs: Msg[], at: number): boolean {
  while (at > 2 && blocks(msgs[at - 2]!).some((b) => b.type === 'text' && b.text === PARTIAL_FAILED)) at -= 2 // the connection dropped with the card already up, and the loop asked the model to go on
  const before = at > 1 ? blocks(msgs[at - 2]!) : []
  return before.length > 0 && blocks(msgs[at - 1]!).some((r) => {
    if (r.type !== 'tool_result' || r.is_error) return false
    const call = before.find((u) => u.type === 'tool_use' && u.id === r.tool_use_id) as { name: string } | undefined
    const out = typeof r.content === 'string' ? r.content : (r.content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('')
    return !!call && !!ctx.plugins.list().flatMap((p) => p.tools).find((d) => d.name === call.name)?.awaitsOwner?.(out)
  })
}
/** The reply at `at` says something to the owner. */
const speaks = (ctx: Ctx, msgs: Msg[], at: number): boolean => says(msgs[at]!) || asks(ctx, msgs, at)
/** A parallel request was answered apart from the chat and only then put into its history. */
const isParallel = (m?: Msg): boolean => !!m && m.role === 'user' && blocks(m).some((b) => b.type === 'text' && b.text.startsWith('<parallel>'))
/** Where the chat's own replies are in its history, from `from` on. */
const replies = (msgs: Msg[], from: number): number[] => msgs.flatMap((m, k) => (k >= from && isReply(m) && !isParallel(msgs[k - 1]) ? [k] : []))
/** Since the owner's message came the Bot wrote something in the chat or ran a tool, in any step, also in a turn that then failed. It had that message in front of it, so it may have dealt with it even when no turn ended with a reply. */
function actedSince(i: Issue, msgs: Msg[]): boolean {
  if (i.asked?.at === undefined) return false
  const { at, messageId } = i.asked
  const own = messageId ? msgs.findIndex((m) => startId(m) === messageId) : msgs.slice(0, at).map((m) => !!startId(m) && !isParallel(m)).lastIndexOf(true) // a turn picked up after a restart names no message: the last one that started a turn
  const from = own < 0 ? at : own // no row of its own, such as words typed into a running turn: from the failure on
  return msgs.some((m, k) => k >= from && m.role === 'assistant' && !isParallel(msgs[k - 1]) && (calls(m) || says(m)))
}
/** The id of the message a turn started with. What comes in during a turn (tool results, the loop's own nudge, words typed into it) has none. */
const startId = (m: Msg): string | undefined => blocks(m).map((b) => (b.type === 'text' ? /^<msg id="([^"]+)"\/>$/.exec(b.text)?.[1] : undefined)).find(Boolean)
/** Where the reply is of the turn that goes on at `from`; none when it was cut off. After an empty reply the loop asks once more, so that one is looked past, and so is one that was cut. */
function replyOf(msgs: Msg[], from: number): number | undefined {
  let end: number | undefined
  for (let k = from; k < msgs.length && !startId(msgs[k]!); k++) {
    end = isReply(msgs[k]!) ? k : undefined
    if (end !== undefined && words(msgs[k]!).length) break
  }
  return end
}
/** Did the turn that goes on at `from` answer the owner's message it is about? Also with NO_REPLY, which the model wrote on purpose; not when it came back with nothing. */
function answers(ctx: Ctx, msgs: Msg[], from: number): boolean {
  const at = replyOf(msgs, from)
  return at !== undefined && (words(msgs[at]!).length > 0 || asks(ctx, msgs, at))
}

/** The history shows a later turn that settles this one, by the rules of `settles` (index.ts). For a turn that ended without `turnDone`: one picked up after a restart. */
function answeredLater(ctx: Ctx, i: Issue, msgs: Msg[]): boolean {
  if (!i.asked) return i.history !== undefined && replies(msgs, i.history).length > 0
  for (let k = i.asked.at ?? 0; k < msgs.length; k++) {
    if (msgs[k]!.role !== 'user' || isParallel(msgs[k])) continue
    const id = startId(msgs[k]!)
    if (id && settledBy(ctx, i.asked, id) && answers(ctx, msgs, k + 1)) return true
  }
  return false
}

/** The turn that failed last was a background one, on top of an owner's message that has no answer: its own good end leaves that message open. */
const owes = (i: Issue): boolean => !!i.asked && !(i.source === 'user' && i.asked.messageId === i.messageId)

/**
 * Does the good end of the run started for this issue settle it? The owner's own message needs an answer. Under a failed background turn it is in front of the model too, but nothing tells whether the reply answers it:
 * that counts only when the owner started the run (they are there and read it) and it says something. After Tabs' own retry nobody is there, so the card stays and asks them to look at the reply.
 */
export function rerunSettles(ctx: Ctx, i: Issue): boolean {
  if (!i.asked) return true
  if (!i.rerun || (owes(i) && !i.rerun.covers)) return false
  const msgs = ctx.msgs.load(i.sessionId!)
  if (!owes(i)) return answers(ctx, msgs, i.rerun.from)
  const at = replyOf(msgs, i.rerun.from) // the run's own turn: it may have gone on to others
  return at !== undefined && speaks(ctx, msgs, at)
}

/** A retried turn's run ended without a new failure being reported: answered means fixed, anything else goes back to the owner. */
function settleTurn(ctx: Ctx, id: string): void {
  try {
    const i = issues(ctx).get(id)
    if (!i || i.status !== 'retrying') return // it failed again (already counted), or was stopped
    if (ctx.msgs.last(i.sessionId!)?.role === 'assistant' && rerunSettles(ctx, i)) return resolve(ctx, i)
    i.replied = actedSince(i, ctx.msgs.load(i.sessionId!))
    delete i.history
    giveUp(ctx, i, env.now())
  } catch { /* the database closed under a late run */ }
}

function startTurn(ctx: Ctx, i: Issue, now: number, by?: 'owner'): boolean {
  const done = ctx.loop.retryUnanswered({ agentId: i.agentId, sessionId: i.sessionId!, source: i.source ?? 'task', history: i.history!, ...(i.scripted ? { scripted: true } : {}), ...(by ? { by } : {}) })
  if (!done) return false
  if (!by) i.retries++
  i.rerun = { from: i.history!, covers: by === 'owner' && i.asked?.at !== undefined } // a parallel request has no place in the history: the model takes it as dealt with
  delete i.history // used: only a new failure report makes it runnable again
  running(ctx, i, now)
  const n = retryDelays(i).length
  ctx.tx.add(i.agentId, i.sessionId!, { kind: 'notice', text: by ? 'Trying the failed reply again.' : `The last reply failed (${i.label}). Trying again by itself (${i.retries} of ${n}).` })
  ctx.audit.log('failure_retry', i.agentId, { id: i.id, kind: i.kind, by: by ?? 'auto', retry: i.retries, cause: i.cause })
  void done.then(() => settleTurn(ctx, i.id), () => settleTurn(ctx, i.id))
  return true
}

/** Counted and saved before the session starts: a crash in between costs one retry and never gives an extra one. Throws, with the reason, when it was not started. */
async function startCoding(ctx: Ctx, i: Issue, now: number, by?: 'owner'): Promise<void> {
  if (!by) i.retries++
  running(ctx, i, now)
  try { await env.resumeSession(ctx, i.ref!, by) } catch (e) { // the coding plugin's own rules and the runner's: permission mode, sign-in, Stop all, memory, one worker per worktree
    const cur = issues(ctx).get(i.id)
    if (cur && isLive(cur)) { if (!by) cur.retries--; giveUp(ctx, cur, now, !by) }
    throw e
  }
  ctx.audit.log('failure_retry', i.agentId, { id: i.id, kind: i.kind, by: by ?? 'auto', retry: i.retries, cause: i.cause })
}

async function autoRetry(ctx: Ctx, i: Issue, now: number): Promise<void> {
  if (!mayAuto(ctx, i) || now - i.retryAt! > POLICY.staleMs) return giveUp(ctx, i, now) // a setting changed since it was planned (the switch, Stop all, Ask first, the model), or its time is long past
  if (i.kind === 'turn') {
    if (startTurn(ctx, i, now)) return
    delete i.history // the chat moved on: this message is no longer the unanswered one
    return giveUp(ctx, i, now)
  }
  try { await startCoding(ctx, i, now) } catch (e) { log.warn('failures', `[failures] ${i.id} not resumed: ${errMsg(e)}`) }
}

/** The very next message after the unanswered one is the Bot's. A parallel request that was folded into the history behind it is another message with its own answer. */
const answered = (ctx: Ctx, i: Issue, msgs: Msg[]): boolean => i.history !== undefined && msgs[i.history]?.role === 'assistant' && (!i.asked || answers(ctx, msgs, i.history))

/** The work went on in another session, which has its own issue when it fails. One that could not start reports nothing to anyone, so it gets its issue here. */
async function handedOn(ctx: Ctx, i: Issue, next: string | undefined, now: number): Promise<false> {
  const to = next ? await env.codeSession(ctx, next) : undefined
  if (to?.state === 'queued') return false // still being started
  const cur = issues(ctx).get(i.id)
  if (!cur || !isLive(cur)) return false
  cancel(ctx, cur, 'Continued in another session', now)
  if (!next || to?.state !== 'failed' || to.gone || to.driven || to.stopped) return false
  const id = taskId({ agentId: i.agentId, handle: CODING + next, kind: 'cli', title: '' })
  if (issues(ctx).get(id)) return false // it ran, and its failure was reported
  record(ctx, {
    id, agentId: i.agentId, kind: 'coding', subject: i.subject, message: to.startError ?? '', eventId: `start:${next}`,
    diag: { ...diagnosisOf('exit'), label: 'the session it was continued in did not start', why: 'It was continued in another session, which could not start.', next: 'Open that session to see why and to start it again.', retry: 'never' },
    extra: { taskTitle: i.taskTitle, sources: i.sources, ref: next },
  }, now)
  return false
}

/** What the world says about an issue, for the cases no event reports. Returns false when it closed or is running. */
async function sync(ctx: Ctx, i: Issue, now: number): Promise<boolean> {
  if (i.kind === 'turn') {
    if (!ctx.agents.get(i.agentId)) { cancel(ctx, i, 'The Bot is gone', now); return false }
    if (ctx.loop.isBusy(i.agentId)) return false // on a turn right now: its end says more than a card would
    if (i.status === 'retrying') { settleTurn(ctx, i.id); return issues(ctx).get(i.id)?.status === 'open' }
    const msgs = i.sessionId ? ctx.msgs.load(i.sessionId) : []
    if ((i.unanswered && msgs.at(-1)?.role === 'assistant' && answered(ctx, i, msgs) && !owes(i)) || answeredLater(ctx, i, msgs)) { resolve(ctx, i, 'Resolved', now); return false } // by a run that reports no turn end (a resume)
    const acted = !i.replied && actedSince(i, msgs) // on every pass: the first turn after the failure may have been silent and a later one not
    if (acted) i.replied = true
    if (turnRunnable(i) && msgs.length !== i.history) { delete i.history; giveUp(ctx, i, now) } // something else ran since: the loop would refuse to run it again, so no retry is planned and the card stops offering one
    else if (acted) { issues(ctx).put(i); if (i.notifiedAt && !snoozed(i, now)) publish(ctx, i) } // new words on the same card, no push
    return true
  }
  if (i.kind === 'coding') {
    const rec = i.ref ? await env.codeSession(ctx, i.ref) : undefined
    const cur = issues(ctx).get(i.id) // the question was asked across an await
    if (!cur || !isLive(cur)) return false
    i = cur
    if (!rec || rec.gone) { cancel(ctx, i, 'The session is gone', now); return false }
    if (rec.handedOn) return handedOn(ctx, i, rec.handedTo, now)
    if (rec.driven) { cancel(ctx, i, 'Followed up by the work that started it', now); return false } // a workflow step or a helper: a second follow-up here would work against that one
    if (rec.stopped) { cancel(ctx, i, 'Stopped', now); return false }
    if (!!i.joined !== rec.bots.includes(i.agentId) || !!i.notes !== rec.notes) { i.joined = rec.bots.includes(i.agentId); i.notes = rec.notes; issues(ctx).put(i) }
    if (rec.state === 'idle' || rec.state === 'waiting') { resolve(ctx, i, 'Resolved', now); return false } // its turn ended well, or it is asking the owner something
    if (rec.state === 'running' || rec.state === 'queued') { if (i.status === 'open') running(ctx, i, now); return false }
    if (i.status === 'retrying' && now - (i.retryStartedAt ?? 0) > 60_000) { if (rec.startError) failedAtStart(ctx, i, rec.startError, now); else giveUp(ctx, i, now); return true } // failed again without a report
    return i.status === 'open'
  }
  // A job said to be running again that is not: the Bot's turn that was to start it failed, was stopped, or ended without doing it.
  if (i.status === 'retrying' && !ctx.loop.isBusy(i.agentId) && !ctx.tasks.list(i.agentId).some((t) => t.status === 'running' && isRunOf(ctx, i, t))) giveUp(ctx, i, now)
  return i.status === 'open'
}

/** One pass: settle, retry what is due, post what is due. Driven by the plugin job (every 15 s); `now` is a parameter so tests move the clock. */
export async function tick(ctx: Ctx, now = env.now()): Promise<void> {
  for (const row of liveIssues(ctx)) {
    if (ctx.boot.quiet) return // also when the stop began during the pass
    try {
      let i = row
      if (!(await sync(ctx, i, now))) continue
      i = issues(ctx).get(i.id) ?? i
      if (i.retryAt !== undefined && (now >= i.retryAt || !mayAuto(ctx, i))) { // the switch went off, Ask first went on: told now, not at the planned time
        await autoRetry(ctx, i, now)
        const cur = issues(ctx).get(i.id)
        if (!cur || cur.status !== 'open') continue
        i = cur
      }
      if (i.retryAt !== undefined) continue // a retry is planned: no card yet, the chat already shows the error
      if (!i.notifiedAt) { if (i.notifyAt !== undefined && now >= i.notifyAt) notify(ctx, i, now, false) }
      else if (i.snoozedUntil !== undefined) { if (now >= i.snoozedUntil) notify(ctx, i, now, true) }
      else if (i.followUpAt !== undefined && now >= i.followUpAt) notify(ctx, i, now, true)
    } catch (e) { log.error('failures', `[failures] ${row.id}: ${errMsg(e)}`) } // one bad issue does not stop the pass
  }
  for (const i of issues(ctx).list()) if (!isLive(i) && now - (i.closedAt ?? i.lastAt) > POLICY.keepClosedMs) issues(ctx).del(i.id)
}

/**
 * The owner's buttons. `carded`: the tap came from the card, which closes itself. Throws HttpError when there is nothing to do, and the card then stays.
 * Try again goes the normal way every time: the loop's turn (gates, approvals, Stop all), the Bot's own tool call for a job, the runner's resume for a session.
 */
export async function act(ctx: Ctx, id: string, action: string, o: { carded?: boolean } = {}, now = env.now()): Promise<Issue> {
  const i = issues(ctx).get(id)
  if (!i) throw new HttpError(404, 'No such failure')
  if (!isLive(i)) throw new HttpError(409, 'That is already closed')
  const shut = (note: string): void => { if (!o.carded) try { ctx.inbox.retract(cardId(i.id), note) } catch { /* no card */ } }
  if (action === 'dismiss') { close(ctx, i, 'dismissed', 'Dismissed', now, o.carded); return i }
  if (action in POLICY.snoozeMs) {
    i.snoozedUntil = now + POLICY.snoozeMs[action]!
    i.notifiedAt ??= now // snoozed before its first card: the snooze's end is that card
    delete i.notifyAt
    issues(ctx).put(i)
    shut('Snoozed')
    return i
  }
  // A tap that can start nothing must not count as one: a job has one Retry.
  const notStopped = (): void => { if (ctx.settings.get().halted) throw new HttpError(409, 'Everything is stopped. Resume first.') }
  if (action === 'investigate') {
    if (i.kind === 'turn') throw new HttpError(400, 'Not a job')
    if (!ctx.agents.get(i.agentId)) throw new HttpError(409, 'The Bot is gone')
    if (i.kind === 'coding' && !i.joined) throw new HttpError(409, 'The Bot is not part of that session')
    notStopped()
    // Only Tabs' own words and the job's name go into the prompt (a session goes by its id: its title may come from what it read). The output is untrusted and the Bot reads it through its own tools.
    const what = i.kind === 'coding' ? `coding session ${i.ref} failed: ${i.label}` : titleOf(i)
    const text = `[Tabs] The owner asked you to look into this: ${what}. It has failed ${i.failures === 1 ? 'once' : `${i.failures} times`}. Find the cause first (read its log or status). Do not run again anything that may already have sent or changed something until you have checked what it did. Then fix the cause, take a different safe route, or tell the owner plainly what is blocking you and what you need.`
    void ctx.loop.sendPrompt({ agentId: i.agentId, messageId: uid(), text, initiator: 'task', why: 'The owner asked the Bot to look into a failure', hidden: true, plain: true, ...(i.sources?.length ? { inheritSources: i.sources } : {}) }).catch((e) => wakeFailed(ctx, i.agentId, titleOf(i), e))
    i.followUpAt = now + POLICY.followUpMs[0]!
    i.notifiedAt ??= now
    delete i.notifyAt
    issues(ctx).put(i)
    shut('Handed to the Bot')
    return i
  }
  if (action === 'retry') {
    if (i.status === 'retrying') throw new HttpError(409, 'It is already running again')
    if (!ownerCanRetry(i)) throw new HttpError(409, 'This cannot be run again from here. Tell the Bot what to do instead.')
    notStopped()
    if (ctx.boot.quiet) throw new HttpError(503, 'Tabs is restarting. Try again in a minute.') // the card stays
    if (i.kind === 'turn') {
      if (!startTurn(ctx, i, now, 'owner')) throw new HttpError(409, ctx.loop.isBusy(i.agentId) ? 'The Bot is busy. Try again when it is done.' : 'The chat has moved on. Send the message again.')
    } else if (i.kind === 'coding') {
      try { await startCoding(ctx, i, now, 'owner') } catch (e) { throw e instanceof HttpError ? e : new HttpError(409, 'The session could not be resumed. Open it to see why.') }
    } else {
      if (!ctx.tasks.retry(i.taskId!)) throw new HttpError(409, 'That job was already run again.')
      i.redo = false // Tasks allows one Retry per failed job
      running(ctx, i, now)
    }
    shut('Trying again')
    return issues(ctx).get(i.id) ?? i
  }
  if (action === 'fix') return i // an in-app link: the client opens Settings
  throw new HttpError(400, 'Unknown action')
}
