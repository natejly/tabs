import { wakeFailed, wakeRuns } from '../../errors.js'
import type { Ctx } from '../../ctx.js'
import { uid, HttpError } from '../../util.js'
import { resume as runnerResume } from '../claude-code/runner.js'
import { sessions } from '../claude-code/store.js'
import type { JEntry, Journal } from './journal.js'
import { ccAlive, env as renv } from './reconcile.js'

/** Test seam: the runner's resume, so a duplicate-guard test can prove it was never called. */
export const env = { resumeSession: runnerResume }

const NOTE = 'Resumed after a restart.'
const note = (ctx: Ctx, agentId: string | undefined, text = NOTE): void => {
  const a = agentId ? ctx.agents.get(agentId) : undefined
  if (a) ctx.tx.add(a.id, a.currentSessionId, { kind: 'assistant_text', text, streaming: false })
}
const tell = (ctx: Ctx, agentId: string, text: string): void =>
  void Promise.resolve(ctx.loop.sendPrompt({ agentId, messageId: uid(), text, initiator: 'agent', hidden: true, queue: true })).catch((e) => wakeFailed(ctx, agentId, 'A resumed job', e))

/** Resume one journal entry. Throws HttpError: 404 unknown, 409 alive/duplicate/nothing to resume. */
export async function resumeEntry(ctx: Ctx, j: Journal, id: string, o: { confirm?: boolean; resumedBy?: 'owner' } = {}): Promise<JEntry> {
  const e = j.get(id)
  if (!e) throw new HttpError(404, 'No such recovery item')
  if (e.status === 'dismissed' || e.status === 'finished') throw new HttpError(409, 'Nothing left to resume')
  const now = renv.now()
  if (e.kind === 'claude-code') {
    const rec = sessions(ctx).get(String(e.data.recId)) // never a session Boathouse did not start
    if (!rec) throw new HttpError(404, 'Not a Boathouse session')
    // Duplicate guard: ask again right now; a second CLI on the same transcript would fork the conversation.
    if (await ccAlive(ctx, { ...e, data: { ...e.data, sdkSessionId: rec.sdkSessionId ?? e.data.sdkSessionId } })) {
      j.setStatus(id, 'running', now)
      throw new HttpError(409, 'Still running')
    }
    if (!rec.sdkSessionId) throw new HttpError(409, 'That session never started, so there is nothing to resume')
    const ask = await env.resumeSession(ctx, rec.id, `Boathouse restarted while you were working. cd into ${rec.cwd} and continue where you left off.`, o.confirm, [rec.cwd], { from: 'system' })
    if (ask) throw new HttpError(409, `Only ${ask.freeMemoryPct}% of memory is free. Resume it again once memory is free.`)
  } else if (e.kind === 'turn') {
    if (!ctx.loop.resumeHeld(String(e.agentId), o.resumedBy)) {
      if (!ctx.loop.hasActiveRun(String(e.agentId))) j.setStatus(id, 'finished', now)
      throw new HttpError(409, 'Nothing to resume (the Bot is busy or already answered)')
    }
    note(ctx, e.agentId)
  } else if (e.kind === 'task') {
    // Background jobs have no checkpoint of their own: the owning Bot decides whether it is still needed.
    if (!e.agentId || !ctx.agents.get(e.agentId)) throw new HttpError(404, 'The Bot is gone')
    if (wakeRuns(ctx, e.agentId)) {
      tell(ctx, e.agentId, `[Boathouse] Task "${e.title}" was interrupted by a restart. Re-run it if it is still needed; otherwise ignore this.`)
      note(ctx, e.agentId)
    } else note(ctx, e.agentId, `Task "${e.title}" was interrupted by a restart and was not re-run, because this Bot's model only runs chats the owner starts. Ask it to re-run the task if it is still needed.`)
  } else {
    const r = ctx.scheduler.get(String(e.data.routineId))
    if (!r) throw new HttpError(404, 'The routine is gone')
    ctx.scheduler.runNow(r.id)
    note(ctx, e.agentId)
  }
  j.setStatus(id, 'resumed', now)
  return j.get(id)!
}

export function dismissEntry(j: Journal, id: string): void {
  if (!j.get(id)) throw new HttpError(404, 'No such recovery item')
  j.setStatus(id, 'dismissed', renv.now())
}
