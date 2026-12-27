import type { Entry } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { wakeRuns } from '../../errors.js'
import { HttpError } from '../../util.js'
import type { PluginManifest, TaskEvent, TurnDone, TurnFailed } from '../types.js'
import { diagnoseTask, diagnoseTurn } from './classify.js'
import { act, AUTO_RETRY, cancel, cardOf, dropRetries, env, jobIssue, POLICY, record, resolve, running, summaryOf, tick, titleOf, triedAgain } from './engine.js'
import { cardId, COLL, CODING, ID, isLive, issues, liveIssues, taskId, turnId, type Issue } from './store.js'

/** Messages whose turn just ended on an error card, in any thread: the loop reports that end to `turnDone` too, and it settles nothing. */
const failedTurns = new WeakMap<Ctx, Set<string>>()

/** The chat's entry of a message the owner sent (typed, or written for them by a plugin). A wake, a reaction and another Bot's message have none. */
function ownerEntry(ctx: Ctx, id?: string): Pick<Entry, 'seq'> & { scripted: boolean } | undefined {
  const e = id ? ctx.tx.get(id) : undefined
  return e?.body.kind === 'user_message' && e.body.initiator === 'user' && !e.body.from ? { seq: e.seq, scripted: !!e.body.scripted } : undefined
}

/** A turn ended on an error card. Only a Bot's own open chat is tracked: a thread a plugin drives is that plugin's to follow up. */
function turnFailed(ctx: Ctx, e: TurnFailed): void {
  if (e.messageId) (failedTurns.get(ctx) ?? failedTurns.set(ctx, new Set()).get(ctx)!).add(e.messageId)
  const agent = ctx.agents.get(e.agentId)
  if (!agent || e.sessionId !== agent.currentSessionId) return
  const id = turnId(e.agentId, e.sessionId)
  const was = issues(ctx).get(id), cur = was && isLive(was) ? was : undefined
  const again = cur?.status === 'retrying' && e.own && !e.messageId // the message that failed before, run again
  const messageId = e.messageId ?? (again ? cur.messageId : undefined)
  const said = ownerEntry(ctx, messageId)
  const theirs = !!said || (e.source === 'user' && !messageId)
  if (e.code === 'halted') { if (cur && (theirs || !cur.asked)) cancel(ctx, cur, 'Stopped'); return } // Stop all is the owner's stop, not a failure; a background turn it ended says nothing about their message
  let asked = cur?.asked
  // After a failed turn of the chat itself the next one has the same words in front of it, so any later message counts. No other turn saw a parallel request's: only what the owner sends once it failed does.
  if (said || (theirs && !again)) asked = { ...(said ? { messageId } : {}), after: e.own ? said?.seq ?? 0 : ctx.tx.lastSeq(e.agentId), ...(e.scripted ? { scripted: true } : {}) }
  else if (cur?.status === 'retrying' && e.own && !again) asked = undefined // the retry ended well, and then the next turn of the same run failed
  let unanswered = false
  try { unanswered = e.own && ctx.msgs.last(e.sessionId)?.role === 'user' } catch { /* a closing database */ }
  record(ctx, {
    id, agentId: e.agentId, kind: 'turn', subject: `${agent.name}'s reply`, diag: diagnoseTurn(e.code, e.message), message: e.message, ...(e.code ? { code: e.code } : {}),
    eventId: `${e.messageId ?? ''}:${e.history}:${e.code ?? ''}`,
    extra: { sessionId: e.sessionId, own: e.own, source: e.source, history: e.history, unanswered, ...(messageId ? { messageId } : {}), ...(asked ? { asked } : {}), ...(e.scripted ? { scripted: true } : {}) },
  })
}

/**
 * Does this good turn of the same chat settle its failed reply? When the owner's message has no answer, only a turn that read a later message of theirs does: a finished job's wake or a
 * reaction is about something else (and a plugin's words for the owner settle only such words). A background turn's own failure is settled by any later turn.
 */
function settles(ctx: Ctx, i: Issue, e: TurnDone): boolean {
  if (i.asked) return [e.messageId, ...(e.read ?? [])].some((id) => { const m = ownerEntry(ctx, id); return !!m && m.seq >= i.asked!.after && (!m.scripted || !!i.asked!.scripted) })
  const sent = (id?: string): number | undefined => (id ? ctx.tx.get(id)?.seq : undefined)
  return !(sent(e.messageId)! < sent(i.messageId)!) // a hidden message has no place in the chat: taken as later
}

/** A later good turn of the chat may settle its failed reply; a job's failure is settled when the Bot's turn about it ended well. */
function turnDone(ctx: Ctx, e: TurnDone): void {
  if (failedTurns.get(ctx)?.delete(e.messageId)) return
  const mine = liveIssues(ctx).filter((i) => i.agentId === e.agentId)
  if (!mine.length) return
  const turn = mine.find((i) => i.id === turnId(e.agentId, e.sessionId)) // of that chat itself: a mission step and a parallel request run in a session of their own
  if (turn && settles(ctx, turn, e)) resolve(ctx, turn)
  if (e.source !== 'task' || e.outcome === 'partial' || e.outcome === 'blocked') return // the Bot tried and did not finish: the owner still hears about it
  // After Try again only the job itself says how it went (its events, or tick() when it was never started), not the Bot's word.
  for (const i of mine) if (i.kind === 'task' && i.taskTitle && e.messageText.includes(`"${i.taskTitle}"`) && !(i.status === 'retrying' && triedAgain(ctx, i))) resolve(ctx, i, 'The Bot dealt with it')
}

const REPEAT = (n: number): string => `[Tabs] This job has now failed ${n} times. Do not start it again unchanged. Find the cause first, and check what it already did before repeating any step that sends or changes something. Then fix the cause, take a different safe route, or tell the owner plainly what is blocking you and what you need.`

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g // a terminal's log is what its screen got, colours included
const lastLine = (s: string): string => s.replace(ANSI, '').split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).pop() ?? ''

function taskEvent(ctx: Ctx, { event, task, told, turn, printed }: TaskEvent): string | void {
  if (event === 'stalled') return
  const open = jobIssue(ctx, task)
  const id = open?.id ?? taskId(task)
  const coding = !!task.handle?.startsWith(CODING)
  if (event === 'started') { if (open) running(ctx, open); return }
  // A coding session's row also ends as done each time the runner starts its dead process again, so that says nothing: sync() reads how the session itself ended.
  if (event === 'finished') { if (open && !coding) resolve(ctx, open); return }
  if (event === 'cancelled') { if (open) cancel(ctx, open); return } // cancelled work is never picked up again
  if (told && !coding && !open) return // the Bot waited for this worker and has the error: it is handled in that same turn, and no wake follows to settle an issue
  const diag = diagnoseTask(task.result, task.exitCode, coding ? 'coding' : task.kind === 'subagent' ? 'subagent' : 'job')
  const i = record(ctx, {
    id, agentId: task.agentId, kind: coding ? 'coding' : 'task', subject: `${coding ? 'Coding session' : task.kind === 'subagent' ? 'Subagent' : 'Job'} "${task.title}"`, diag,
    message: lastLine(printed ?? task.result ?? ''), eventId: `${task.id}:${turn ?? 'failed'}`,
    // A job's Bot is woken with the failure and gets first go; a coding session's Bots are told by its own plugin, so its card is not held back.
    grace: !coding && wakeRuns(ctx, task.agentId, 'task') ? POLICY.taskGraceMs : 0,
    extra: { taskId: task.id, taskTitle: task.title, redo: !!task.retryable && !!task.retry, ...(ctx.tasks.sourcesOf(task.id).length ? { sources: ctx.tasks.sourcesOf(task.id) } : {}), ...(task.sessionId ? { sessionId: task.sessionId } : {}), ...(coding ? { ref: task.handle!.slice(CODING.length) } : {}) },
  })
  return !coding && i.failures > 1 ? REPEAT(i.failures) : undefined
}

const dto = (i: Issue) => ({
  id: i.id, agentId: i.agentId, kind: i.kind, status: i.status, title: titleOf(i), summary: summaryOf(i), cause: i.cause, why: i.why, next: i.next,
  failures: i.failures, retries: i.retries, firstAt: i.firstAt, lastAt: i.lastAt,
  ...(i.retryAt !== undefined ? { retryAt: i.retryAt } : {}), ...(i.snoozedUntil !== undefined ? { snoozedUntil: i.snoozedUntil } : {}), ...(i.followUpAt !== undefined ? { followUpAt: i.followUpAt } : {}),
  followUps: i.followUps, ...(i.closedAt !== undefined ? { closedAt: i.closedAt } : {}), ...(i.note ? { note: i.note } : {}),
})

const failures: PluginManifest = {
  id: ID,
  name: 'Failure follow-up',
  icon: 'refresh',
  version: '1.0.0',
  description: 'Keeps failed replies, jobs and coding sessions in view until they are fixed',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  alwaysOn: true,
  defaultEnabled: true,
  collections: [COLL],
  settings: { fields: [{ key: AUTO_RETRY, kind: 'toggle', label: 'Try failed work again by itself', desc: 'When a model provider fails, Tabs runs the reply or coding session again, up to 3 times. This can use paid model time while you are away.', default: false }] },
  turnFailed,
  turnDone,
  taskEvent,
  // The owner pressed Stop on this chat: whatever failed in it is not picked up again.
  onInterrupt(ctx, t) { const i = issues(ctx).get(turnId(t.agentId, t.sessionId)); if (i) cancel(ctx, i) },
  onChatCut(ctx, agentId, sessionId) { const i = issues(ctx).get(turnId(agentId, sessionId)); if (i) cancel(ctx, i, 'The chat was started fresh') },
  halt: (ctx) => dropRetries(ctx),
  haltAgent: (ctx, agentId) => dropRetries(ctx, agentId),
  onAgentDelete(ctx, agentId) {
    for (const i of issues(ctx).list(agentId)) { if (isLive(i)) try { ctx.inbox.retract(cardId(i.id), 'The Bot is gone') } catch { /* no card */ } }
    issues(ctx).delByAgent(agentId)
  },
  jobs: [{ id: 'failures', every: 15_000, run: (ctx) => tick(ctx) }],
  inbox: {
    act: async (ctx, item, action) => { await act(ctx, item.id.slice(cardId('').length), action.id, { carded: true }) },
    // Boot: the cards of issues still open are kept (same id and reminder number, so nothing is posted twice); a card whose issue closed or is snoozed is closed.
    reconcile: (ctx) => liveIssues(ctx).filter((i) => i.status === 'open' && i.notifiedAt !== undefined && !(i.snoozedUntil !== undefined && env.now() < i.snoozedUntil)).map((i) => cardOf(ctx, i)),
  },
  health(ctx) {
    const live = liveIssues(ctx)
    return live.length ? { open: live.filter((i) => i.status === 'open').length, retrying: live.filter((i) => i.status === 'retrying').length, waitingRetry: live.filter((i) => i.retryAt !== undefined).length } : undefined
  },
  routes(app, ctx) {
    // Open ones first, then what closed in the last day (so "it fixed itself" is visible too).
    app.get('/api/failures', (c) => {
      const now = env.now()
      const all = issues(ctx).list().filter((i) => isLive(i) || now - (i.closedAt ?? 0) < 86_400_000).sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.lastAt - a.lastAt)
      return c.json({ items: all.map(dto) })
    })
    app.post('/api/failures/:id/:action', async (c) => {
      const action = c.req.param('action')
      if (!['retry', 'investigate', 'snooze', 'snooze-day', 'dismiss'].includes(action)) throw new HttpError(404, 'Not found')
      if (action === 'retry' && issues(ctx).get(c.req.param('id'))?.kind === 'coding') { const no = denyNonOwner(c); if (no) return no } // as the session's own Resume
      return c.json({ ok: true, item: dto(await act(ctx, c.req.param('id'), action)) })
    })
  },
}
export default failures
