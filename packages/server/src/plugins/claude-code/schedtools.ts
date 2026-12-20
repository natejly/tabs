import type { Ctx } from '../../ctx.js'
import { MAX_ACTIVE_ROUTINES } from '../../tools/routines.js'
import type { Rec } from './store.js'

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const mine = (ctx: Ctx, p: Rec) => ctx.scheduler.list(p.agentId).filter((r) => r.code?.repoId === p.repoId && r.createdBySession === p.id)

/**
 * schedule_task and friends for a coding session's own agent (T3 `schedule_task`). Off until the owner's `agentSchedules` switch is on.
 * A session sees and changes only the tasks it made. A tainted session cannot schedule: the prompt would run later with no one watching.
 */
export function scheduleCall(ctx: Ctx, p: Rec, name: string, a: Record<string, unknown>): string {
  if (!ctx.settings.get().agentSchedules) throw new Error('Scheduling from coding sessions is off. The owner can turn it on in Settings › Advanced.')
  const line = (r: ReturnType<typeof mine>[number]) => `${r.id} · ${r.name} · ${r.state} · ${r.trigger.kind === 'cron' ? r.trigger.cron : r.trigger.kind === 'once' ? new Date(r.trigger.at).toISOString() : r.trigger.kind} · ${r.code?.destination === 'new' ? 'new session each run' : r.code?.destination === 'fresh' ? 'one session, fresh each run' : 'one session'} · next ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'none'}${r.lastResult ? ` · last: ${r.lastResult.outcome}` : ''}`
  const own = (): ReturnType<typeof mine>[number] => {
    const id = str(a.id); const r = mine(ctx, p).find((x) => x.id === id)
    if (!r) throw new Error('No such scheduled task among the ones this session made (list_scheduled_tasks shows them).')
    return r
  }
  if (name === 'list_scheduled_tasks') { const l = mine(ctx, p); return l.length ? l.map(line).join('\n') : 'No scheduled tasks made by this session.' }
  if (name === 'delete_scheduled_task') { const r = own(); ctx.scheduler.remove(r.id); return `Deleted "${r.name}".` }
  if (name === 'run_scheduled_task_now') { const r = own(); ctx.scheduler.runNow(r.id); return `Started "${r.name}".` }
  if (p.tainted) throw new Error('This session read untrusted content, so it cannot schedule work that runs unattended. Ask the owner.')
  if (p.scratch) throw new Error('A scratch session has no project to run the task in.')
  const trigger = str(a.cron) ? { kind: 'cron' as const, cron: str(a.cron)! } : str(a.onceAt) ? { kind: 'once' as const, at: Date.parse(str(a.onceAt)!) } : undefined
  if (trigger?.kind === 'once' && !Number.isFinite(trigger.at)) throw new Error('"onceAt" must be an ISO time')
  const dest = str(a.destination) ?? 'bound'
  if (!['new', 'bound', 'fresh'].includes(dest)) throw new Error('"destination" must be new, bound or fresh')
  const send = str(a.sendMode) ?? 'queue'
  if (send !== 'queue' && send !== 'steer') throw new Error('"sendMode" must be queue or steer')
  const sendMode: 'queue' | 'steer' = send
  const code = { repoId: p.repoId, ...(p.engine ? { engine: p.engine } : {}), destination: dest === 'bound' ? 'continue' as const : dest as 'new' | 'fresh', ...(dest === 'new' ? {} : { sessionId: p.id }), send: sendMode }
  if (str(a.id)) {
    const r = own()
    const next = ctx.scheduler.update(r.id, { ...(str(a.name) ? { name: str(a.name) } : {}), ...(str(a.prompt) ? { prompt: str(a.prompt) } : {}), ...(trigger ? { trigger } : {}), ...(a.destination || a.sendMode ? { code: { ...r.code!, ...code } } : {}), ...(typeof a.enabled === 'boolean' ? { paused: !a.enabled } : {}) })
    return `Updated "${next.name}". Next run: ${next.nextRunAt ? new Date(next.nextRunAt).toISOString() : 'none'}.`
  }
  const prompt = str(a.prompt)
  if (!prompt || !trigger || !str(a.name)) throw new Error('"name", "prompt" and one of "cron" or "onceAt" are required')
  if (ctx.scheduler.list(p.agentId).filter((x) => x.state === 'active').length >= MAX_ACTIVE_ROUTINES) throw new Error(`This Bot already has ${MAX_ACTIVE_ROUTINES} active routines, the limit.`)
  const r = ctx.scheduler.create(p.agentId, { name: str(a.name)!, prompt, trigger, code, createdBySession: p.id })
  return `Scheduled "${r.name}" (${r.id}). Next run: ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'none'}.`
}
