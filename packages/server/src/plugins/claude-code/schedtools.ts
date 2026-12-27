import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { MAX_ACTIVE_ROUTINES, uid } from '../../util.js'
import { targetFor } from './perms.js'
import type { Rec } from './store.js'

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const mine = (ctx: Ctx, p: Rec) => ctx.scheduler.list(p.agentId).filter((r) => r.code?.repoId === p.repoId && r.createdBySession === p.id)

/**
 * schedule_task and friends for a coding session's own agent (`schedule_task`). Off until the owner's `agentSchedules` switch is on.
 * A session sees and changes only the tasks it made. A tainted session cannot schedule: the prompt would run later with no one watching.
 */
export async function scheduleCall(ctx: Ctx, p: Rec, name: string, a: Record<string, unknown>, signal: AbortSignal = new AbortController().signal): Promise<string> {
  if (!ctx.settings.get().agentSchedules) throw new Error(`Scheduling from coding sessions is off. The owner can turn it on in ${SETTINGS_PATHS.codingPermissions}.`)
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
  // sec-7-08: a scheduled prompt runs later with nobody watching, so each create and update is the owner's per-task consent (same card as the outside agent's schedule_task). Denial throws.
  const confirm = async (verb: 'create' | 'update', nm: string, when: string, prompt: string): Promise<void> => {
    const t = targetFor(ctx, p)
    if (!t) throw new Error('The Bot that owns this session no longer exists.')
    const dst = dest === 'new' ? 'a new coding session each run' : dest === 'fresh' ? 'a fresh coding session each run' : `this session ("${p.title}")`
    const g = await ctx.gate.ask({
      t: { ...t, mSessionId: `code:${p.id}` }, surface: 'writes', toolName: 'schedule_task', toolUseId: uid(), toolEntryId: uid(), input: { name: nm, prompt },
      title: `Coding session: ${verb} a scheduled task`, summary: `Session "${p.title}" wants to ${verb} the scheduled task "${nm}" (${when}), running in ${dst}`,
      detail: `It would run unattended on that schedule. The prompt comes from a coding agent, not from you.\n\nName: ${nm}\nWhen: ${when}\nRuns in: ${dst}\n\n${prompt}`,
      signal, source: 'agent', strict: true, force: true, chatRule: false, grant: false, run: p.id,
    })
    if (!g.ok) throw new Error(`The owner declined: ${g.reason}`)
  }
  const whenOf = (t: { kind: 'cron'; cron: string } | { kind: 'once'; at: number } | { kind: string } | undefined): string => !t ? 'no schedule' : t.kind === 'cron' ? (t as { cron: string }).cron : t.kind === 'once' ? new Date((t as { at: number }).at).toISOString() : t.kind
  if (str(a.id)) {
    const r = own()
    await confirm('update', str(a.name) ?? r.name, whenOf(trigger ?? r.trigger), str(a.prompt) ?? r.prompt)
    const next = ctx.scheduler.update(r.id, { ...(str(a.name) ? { name: str(a.name) } : {}), ...(str(a.prompt) ? { prompt: str(a.prompt) } : {}), ...(trigger ? { trigger } : {}), ...(a.destination || a.sendMode ? { code: { ...r.code!, ...code } } : {}), ...(typeof a.enabled === 'boolean' ? { paused: !a.enabled } : {}) })
    return `Updated "${next.name}". Next run: ${next.nextRunAt ? new Date(next.nextRunAt).toISOString() : 'none'}.`
  }
  const prompt = str(a.prompt)
  if (!prompt || !trigger || !str(a.name)) throw new Error('"name", "prompt" and one of "cron" or "onceAt" are required')
  if (ctx.scheduler.list(p.agentId).filter((x) => x.state === 'active').length >= MAX_ACTIVE_ROUTINES) throw new Error(`This Bot already has ${MAX_ACTIVE_ROUTINES} active routines, the limit.`)
  await confirm('create', str(a.name)!, whenOf(trigger), prompt)
  const r = ctx.scheduler.create(p.agentId, { name: str(a.name)!, prompt, trigger, code, createdBySession: p.id })
  return `Scheduled "${r.name}" (${r.id}). Next run: ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'none'}.`
}
