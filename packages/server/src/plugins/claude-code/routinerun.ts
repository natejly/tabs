import type { Routine, RoutineCode } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { assertAttended } from './attended.js'
import { clearRec } from './clearctx.js'
import { engineView } from './ownerstart.js'
import { pickEngine } from './engines.js'
import { closeIdle, create, liveRec, note, resume, save, steer } from './runner.js'
import { repoOf, sessions, type Rec } from './store.js'

type Target = Pick<Routine, 'name' | 'agentId'> & { code: RoutineCode; promptBy?: 'owner' | 'bot' }

/**
 * One scheduled run of a routine that targets a coding session (T3 scheduled tasks): a new session each run, or the one session it keeps
 * (`continue` keeps the conversation, `fresh` forgets it first). A busy session queues the prompt as its next turn, or with `send: steer` injects it.
 * Returns the session the prompt went to; the caller remembers it so the next run finds the same one.
 */
export async function startCodeRun(ctx: Ctx, r: Target, text: string): Promise<{ sessionId: string; summary: string }> {
  const c = r.code
  if (!repoOf(ctx, c.repoId)) throw new Error('The project this scheduled task runs in is gone.')
  const by = { from: 'bot' as const, botId: r.agentId, name: `Scheduled task "${r.name}"` }
  const prior = c.destination === 'new' || !c.sessionId ? undefined : liveRec(ctx, c.sessionId) ?? sessions(ctx).get(c.sessionId)
  if (prior && !prior.discardedAt && !prior.continuedOn) {
    await assertAttended(ctx, 'routine', prior)
    if (c.destination === 'fresh' && prior.state !== 'running' && prior.state !== 'waiting') {
      if (liveRec(ctx, prior.id) && !closeIdle(ctx, prior.id)) throw new Error('Skipped: the session is mid-turn, so it was not reset.')
      const s = sessions(ctx).get(prior.id)!
      clearRec(s, '')
      save(ctx, s, true)
    }
    if (liveRec(ctx, prior.id)) {
      await steer(ctx, prior.id, text, c.send === 'steer' ? 'now' : 'next', undefined, undefined, by)
      return { sessionId: prior.id, summary: c.send === 'steer' ? 'Sent to the running session' : 'Queued for the session' }
    }
    if (prior.state !== 'running' && prior.state !== 'waiting' && prior.state !== 'queued') {
      const m = await resume(ctx, prior.id, text, undefined, undefined, by)
      if (m) throw new Error(`Skipped: free memory is ${m.freeMemoryPct}%, below 20%.`)
      return { sessionId: prior.id, summary: 'Resumed the session' }
    }
    throw new Error(`Skipped: the session is ${prior.state}.`)
  }
  const engine = c.engine ?? pickEngine(ctx, r.agentId)
  const eng = await engineView(ctx, engine)
  if (!eng.ready) throw new Error(`Skipped: ${eng.hint ?? `${eng.label} is not ready.`}`)
  await assertAttended(ctx, 'routine', { engine } as Rec)
  const s = await create(ctx, {
    agentId: r.agentId, source: 'routine', origin: 'agent', repoId: c.repoId, prompt: text, title: r.name, engine,
    ...(c.model && c.model !== 'default' ? { model: c.model } : {}), ...(c.effort ? { effort: c.effort } : {}),
    parent: { agentId: r.agentId, name: `scheduled task "${r.name}"` },
    ...(r.promptBy !== 'owner' ? { tainted: true, taintSources: ['routine'] } : {}), // a prompt a Bot wrote starts a session no broader than that Bot's trust
  })
  if ('needsConfirmation' in s) throw new Error(`Skipped: free memory is ${s.freeMemoryPct}%, below 20%.`)
  note(ctx, s, `Started by scheduled task "${r.name}"`)
  return { sessionId: s.id, summary: `Started session "${s.title}"` }
}
