import { log } from '../../log.js';
import type { Routine, Task } from '@boathouse/protocol'
import { proactivityOf } from '../../agents.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { localMinutes, toMinutes } from '../../heartbeat.js'
import { routineIntent } from '../../feel.js'
import { promiseOf, followUp, digestBody } from './decide.js'
import type { PluginManifest, TurnDone } from '../types.js'
import { errMsg } from '../../util.js'

export interface Watch {
  id: string
  agentId: string
  subject: string
  kind: 'job' | 'routine' | 'wait'
  end: string
  intervalMs: number
  nextAt: number
  last?: string
  status: 'active' | 'paused'
}

const watches = (ctx: Ctx) => ctx.store<Watch>('watches')
const JOB_END = 'finishes, fails, or the log stalls'

export function onTask(ctx: Ctx, task: Task): void {
  const id = `job:${task.id}`
  const store = watches(ctx)
  if (task.status !== 'running') {
    if (store.get(id)) store.del(id)
    return
  }
  const cur = store.get(id)
  if (cur) {
    if (task.stalledAt && cur.last !== 'stalled') store.put({ ...cur, last: 'stalled' })
    return
  }
  const intervalMs = (ctx.settings.get().loop.jobStallMin || 10) * 60_000
  store.put({ id, agentId: task.agentId, subject: task.id, kind: 'job', end: JOB_END, intervalMs, nextAt: Date.now() + intervalMs, status: 'active' })
}

export function onRoutine(ctx: Ctx, r: Routine): void {
  if (r.name.startsWith('Check: ')) return
  const id = `routine:${r.id}`
  const store = watches(ctx)
  if (r.state === 'done') {
    store.del(id)
    return
  }
  const existing = store.get(id)
  if (r.state === 'paused' || r.paused) {
    if (existing && existing.status !== 'paused') store.put({ ...existing, status: 'paused' })
    return
  }
  if (existing) {
    if (existing.status === 'paused') store.put({ ...existing, status: 'active' })
    return
  }
  const wait = !!r.until || r.name.startsWith('Follow up:')
  const intervalMs = r.trigger.kind === 'once' ? Math.max(15 * 60_000, r.trigger.at - Date.now()) : 60 * 60_000
  const end = r.until ? 'stops when the routine reports done' : wait ? 'the follow-up time' : 'pauses or is deleted when you stop it'
  store.put({ id, agentId: r.agentId, subject: r.id, kind: wait ? 'wait' : 'routine', end, intervalMs, nextAt: Date.now() + intervalMs, status: 'active' })
}

/** Bump due watches. An unchanged job or routine stays quiet. A finished subject is deleted. */
export function sweep(ctx: Ctx, now = Date.now()): void {
  const store = watches(ctx)
  for (const w of store.list()) {
    if (w.status !== 'active' || now < w.nextAt) continue
    if (w.kind === 'job') {
      const t = ctx.tasks.get(w.subject)
      if (!t || t.status !== 'running') { store.del(w.id); continue }
      store.put({ ...w, last: t.stalledAt ? 'stalled' : 'running', nextAt: now + w.intervalMs })
      continue
    }
    const r = ctx.scheduler.get(w.subject)
    if (!r || r.state === 'done') { store.del(w.id); continue }
    if (r.paused || r.state === 'paused') { store.put({ ...w, status: 'paused' }); continue }
    store.put({ ...w, last: `${r.state}:${r.lastResult?.outcome ?? ''}`, nextAt: now + w.intervalMs })
  }
}

function dayKey(now: Date, tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now) } catch { return now.toISOString().slice(0, 10) }
}

function localEnd(now: number, tz: string): number {
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now))
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0)
    return now + ((24 * 60) - (n('hour') * 60 + n('minute'))) * 60_000
  } catch { return now + 12 * 3_600_000 }
}

export function digestDue(ctx: Ctx, now = new Date()): boolean {
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main) return false
  const hm = proactivityOf(main).digestTime ?? '08:30'
  const m = localMinutes(now, ctx.settings.timezone())
  const start = toMinutes(hm)
  if (m < start || m >= start + 60) return false
  return kvGet(ctx.db, 'proactive:digest') !== dayKey(now, ctx.settings.timezone())
}

/** One inbox row: overnight runs, what's waiting on you, what's scheduled today. Nothing to say posts nothing. */
export function postMorning(ctx: Ctx, now = new Date()): boolean {
  if (!digestDue(ctx, now)) return false
  const tz = ctx.settings.timezone()
  kvSet(ctx.db, 'proactive:digest', dayKey(now, tz))
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main) return false
  const t = now.getTime()
  // ponytail: 14h lookback, not a calendar night. Widen if a late evening run gets missed.
  const start = t - 14 * 3_600_000
  const end = localEnd(t, tz)
  const clip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 40)
  const body = digestBody({
    overnight: [
      ...ctx.tasks.list().filter((task) => task.status !== 'running' && (task.endedAt ?? 0) >= start && (task.endedAt ?? 0) <= t).map((task) => clip(`${task.title} ${task.status}`)),
      ...ctx.scheduler.list().filter((r) => (r.lastRunAt ?? 0) >= start && (r.lastRunAt ?? 0) <= t).map((r) => clip(r.name)),
    ],
    waiting: ctx.inbox.list().filter((i) => i.actionable && !i.id.startsWith('proactive:digest:')).map((i) => clip(i.title)),
    today: ctx.scheduler.list().filter((r) => r.state === 'active' && r.nextRunAt != null && r.nextRunAt <= end).map((r) => clip(r.name)),
  })
  if (!body) return false
  ctx.inbox.publish({ id: `proactive:digest:${dayKey(now, tz)}`, pluginId: 'proactive', agentId: main.id, kind: 'info', title: 'Morning digest', summary: body, actionable: false, href: `chat/${main.id}` })
  return true
}

function onTurn(ctx: Ctx, e: TurnDone): void {
  if (e.source !== 'user') return
  const agent = ctx.agents.get(e.agentId)
  if (!agent) return
  if (routineIntent(e.messageText, Date.now(), ctx.settings.timezone())?.action === 'create') return
  const p = promiseOf(e.text)
  if (p) {
    const name = `Follow up: ${p.what}`.slice(0, 80)
    if (!ctx.scheduler.list(e.agentId).some((r) => r.name === name && r.state === 'active')) {
      try {
        const r = ctx.scheduler.create(e.agentId, {
          name,
          prompt: `You promised to act once this lands: ${p.what}. Check it. Tell the owner only if it changed, you need a decision, or you are blocked. Otherwise reply NO_REPLY.`,
          trigger: { kind: 'once', at: p.at },
        })
        onRoutine(ctx, r)
        ctx.suggestions.addNotice(e.agentId, `Scheduled a follow-up for ${p.what}.`)
      } catch (err) { log.error('proactive', `[proactive] promise: ${errMsg(err)}`) }
    }
    return
  }
  const offer = followUp(e.messageText, e.text)
  if (!offer) return
  try {
    ctx.suggestions.create(
      { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId },
      { quiet: false, tainted: false, sources: new Set(), source: 'user' },
      { kind: 'routine', name: offer.name, prompt: offer.prompt, cron: offer.cron },
      offer.reason,
    )
  } catch { /* duplicate or at the open limit: do not stack another */ }
}

const proactive: PluginManifest = {
  id: 'proactive',
  name: 'Proactive',
  icon: 'bell',
  version: '1.0.0',
  description: 'Watches jobs and posts a morning digest',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  collections: ['watches'],
  turnDone: onTurn,
  start(ctx) {
    for (const t of ctx.tasks.list()) if (t.status === 'running') onTask(ctx, t)
    for (const r of ctx.scheduler.list()) if (r.state === 'active') onRoutine(ctx, r)
    const off = ctx.hub.subscribe((ch, p) => {
      if (ch === 'task') onTask(ctx, p as Task)
      else if (ch === 'routine') onRoutine(ctx, p as Routine)
    })
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return off
    const timer = setInterval(() => {
      try { sweep(ctx); postMorning(ctx) } catch (e) { log.error('proactive', `[proactive] ${errMsg(e)}`) }
    }, 60_000)
    timer.unref()
    return () => { off(); clearInterval(timer) }
  },
}
export default proactive
