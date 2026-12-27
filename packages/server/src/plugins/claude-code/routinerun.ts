import { isNoReply, type Routine, type RoutineCode } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { ATTENDED_MESSAGE, assertAttended } from './attended.js'
import { clearRec } from './clearctx.js'
import { engineView } from './ownerstart.js'
import { pickEngine } from './engines.js'
import { closeIdle, create, liveRec, note, resume, save, steer } from './runner.js'
import { repoOf, sessions, type Rec } from './store.js'

/** Why a scheduled run did not start, for the card the owner gets. `busy`: the session it goes to is still at work, so the next slot tries again. */
export class NotStarted extends Error {
  constructor(readonly code: 'project' | 'session' | 'engine' | 'attended' | 'memory' | 'busy', message: string) { super(message) }
}
const noMemory = (pct: number) => new NotStarted('memory', `Skipped: free memory is ${pct}%, below 20%.`)
/** The refusal is written for a Bot; the reader here is the owner. */
const attended = (ctx: Ctx, s: Rec): Promise<void> => assertAttended(ctx, 'routine', s).catch((e) => {
  throw errMsg(e) === ATTENDED_MESSAGE ? new NotStarted('attended', 'Its coding tool runs on your own sign-in, which may be a subscription, so a schedule cannot send it work. Edit the task to pick another.') : e
})
const engineOf = (ctx: Ctx, agentId: string): ReturnType<typeof pickEngine> => { try { return pickEngine(ctx, agentId) } catch (e) { throw new NotStarted('engine', errMsg(e)) } }

type Target = Pick<Routine, 'name' | 'agentId'> & { code: RoutineCode; promptBy?: 'owner' | 'bot' }

/**
 * One scheduled run of a routine that targets a coding session (scheduled tasks): a new session each run, or the one session it keeps
 * (`continue` keeps the conversation, `fresh` forgets it first). A busy session queues the prompt as its next turn, or with `send: steer` injects it.
 * Returns the session the prompt went to; the caller remembers it so the next run finds the same one.
 */
export async function startCodeRun(ctx: Ctx, r: Target, text: string): Promise<{ sessionId: string; summary: string; queued?: true }> {
  const c = r.code
  if (!repoOf(ctx, c.repoId)) throw new NotStarted('project', 'The project this scheduled task runs in is gone. Edit the task to pick another.')
  const by = { from: 'bot' as const, botId: r.agentId, name: `Scheduled task "${r.name}"` }
  const prior = c.destination === 'new' || !c.sessionId ? undefined : followMoved(ctx, c.sessionId)
  if (prior?.discardedAt) throw new NotStarted('session', 'Skipped: the session this task continues was discarded. Edit the task to pick another.') // never quietly start a new one in its place
  if (prior) {
    await attended(ctx, prior)
    if (c.destination === 'fresh' && prior.state !== 'running' && prior.state !== 'waiting') {
      if (liveRec(ctx, prior.id) && !closeIdle(ctx, prior.id)) throw new NotStarted('busy', 'Skipped: the session is mid-turn, so it was not reset.')
      const s = sessions(ctx).get(prior.id)!
      clearRec(s, '')
      save(ctx, s, true)
    }
    if (liveRec(ctx, prior.id)) {
      const busy = prior.state === 'running' || prior.state === 'waiting'
      if (busy && c.send !== 'steer' && alreadyQueued(ctx, prior.id, by.name)) throw new NotStarted('busy', 'Skipped: the last run is still queued behind a running turn.') // one waiting prompt per task, never a pile-up
      await steer(ctx, prior.id, text, c.send === 'steer' ? 'now' : 'next', undefined, undefined, by)
      return busy && c.send !== 'steer' ? { sessionId: prior.id, summary: 'Queued behind the running turn', queued: true } : { sessionId: prior.id, summary: busy ? 'Steered the running turn' : 'Sent to the session' }
    }
    if (prior.state !== 'running' && prior.state !== 'waiting' && prior.state !== 'queued') {
      const m = await resume(ctx, prior.id, text, undefined, undefined, by)
      if (m) throw noMemory(m.freeMemoryPct)
      return { sessionId: prior.id, summary: 'Resumed the session' }
    }
    throw new NotStarted('busy', `Skipped: the session is ${prior.state}.`)
  }
  const engine = c.engine ?? engineOf(ctx, r.agentId)
  const eng = await engineView(ctx, engine)
  if (!eng.ready) throw new NotStarted('engine', `Skipped: ${eng.hint ?? `${eng.label} is not ready.`}`)
  await attended(ctx, { engine } as Rec)
  const s = await create(ctx, {
    agentId: r.agentId, source: 'routine', origin: 'agent', repoId: c.repoId, prompt: c.settle && c.destination === 'new' ? `${text}\n\nIf there is nothing to report and you changed no files, reply with exactly NO_REPLY.` : text, title: r.name, engine,
    ...(c.model && c.model !== 'default' ? { model: c.model } : {}), ...(c.effort ? { effort: c.effort } : {}),
    parent: { agentId: r.agentId, name: `scheduled task "${r.name}"` },
    ...(r.promptBy !== 'owner' ? { tainted: true, taintSources: ['routine'] } : {}), // a prompt a Bot wrote starts a session no broader than that Bot's trust
  })
  if ('needsConfirmation' in s) throw noMemory(s.freeMemoryPct)
  if (c.settle && c.destination === 'new') { s.settleQuiet = true; save(ctx, s, true) }
  note(ctx, s, `Started by scheduled task "${r.name}"`)
  return { sessionId: s.id, summary: `Started session "${s.title}"` }
}

/** The session a task keeps, following "continued on" hops (the owner moved it to another engine or computer) so the task goes where the work went. */
function followMoved(ctx: Ctx, id: string): Rec | undefined {
  let cur = liveRec(ctx, id) ?? sessions(ctx).get(id)
  for (let i = 0; i < 5 && cur?.continuedOn; i++) cur = liveRec(ctx, cur.continuedOn.sessionId) ?? sessions(ctx).get(cur.continuedOn.sessionId) ?? cur
  return cur
}

/** True while a prompt this same task sent is still waiting in the session's hold queue. */
export const alreadyQueued = (ctx: Ctx, id: string, name?: string): boolean => !!name && !!(liveRec(ctx, id) ?? sessions(ctx).get(id))?.held?.some((m) => m.name === name)

/** A task session that was asked to settle: when its turn ends with NO_REPLY and no file changed, discard it (the worktree cleanup never drops unpushed or dirty work). */
export function wantsSettle(s: Rec): boolean {
  const r = s.result
  return !!s.settleQuiet && !s.discardedAt && !!s.lastText && isNoReply(s.lastText) && !!r && !r.dirty && !r.commitsAhead && !r.filesChanged
}
