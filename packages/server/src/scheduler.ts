import { Cron } from 'croner'
import { MIN_ROUTINE_INTERVAL_MIN, type Routine } from '@grokbot/protocol'
import { proactivityOf } from './agents.js'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { deliverDigest, inActiveHours } from './heartbeat.js'
import { HttpError, uid } from './util.js'

type RoutineInput = { name: string; prompt: string; cron: string; timezone?: string }

/** One croner job per active routine. On fire: routine_event + a queued turn. */
export class Scheduler {
  private coll: Coll<Routine>
  private jobs = new Map<string, Cron>()
  private timer?: NodeJS.Timeout
  constructor(private ctx: Ctx) {
    this.coll = new Coll<Routine>(ctx.db, 'routines')
  }

  list = (agentId?: string): Routine[] => this.coll.list(agentId)
  get = (id: string): Routine | undefined => this.coll.get(id)

  start(): void {
    for (const r of this.list()) this.arm(r)
    // P3/P5: heartbeat + digest clock. ponytail: one 60 s tick for all Bots; fine into the hundreds of Bots.
    this.timer = setInterval(() => this.tick(), 60_000)
    this.timer.unref()
  }

  /** Due heartbeats and digests. `now` is injectable for tests. */
  tick(now = new Date()): void {
    const { ctx } = this
    if (ctx.settings.get().halted) return
    const tz = ctx.settings.get().timezone
    for (const a of ctx.agents.list()) {
      if (a.kind !== 'bot') continue
      const p = proactivityOf(a)
      const due = now.getTime() - (a.lastHeartbeatAt ?? 0) >= Math.max(30, p.heartbeat.everyMinutes) * 60_000
      if (p.heartbeat.enabled && due && inActiveHours(now, tz, p.activeHours) && !ctx.usage.isPaused(a.id)) void ctx.loop.heartbeat(a.id).catch((e) => console.warn('[heartbeat]', e))
      deliverDigest(ctx, a, now)
    }
  }

  stop(): void {
    clearInterval(this.timer)
    for (const j of this.jobs.values()) j.stop()
    this.jobs.clear()
  }

  create(agentId: string, i: RoutineInput): Routine {
    const timezone = i.timezone || this.ctx.settings.get().timezone
    this.validate(i.cron, timezone)
    const r: Routine = { id: uid(), agentId, name: i.name, prompt: i.prompt, cron: i.cron, timezone, paused: false, lastRunAt: null, nextRunAt: null }
    this.save(r)
    this.event(r, 'created')
    this.ctx.audit.log('routine_created', agentId, { routineId: r.id, name: r.name, cron: r.cron, timezone })
    return r
  }

  update(id: string, patch: Partial<Pick<Routine, 'name' | 'prompt' | 'cron' | 'timezone' | 'paused'>>): Routine {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    const next = { ...r, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Routine
    if (next.cron !== r.cron || next.timezone !== r.timezone) this.validate(next.cron, next.timezone)
    this.save(next)
    this.ctx.audit.log('routine_updated', r.agentId, { routineId: r.id, patch })
    if (patch.paused !== undefined && patch.paused !== r.paused) this.event(next, next.paused ? 'paused' : 'resumed')
    return next
  }

  remove(id: string): void {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    this.jobs.get(id)?.stop()
    this.jobs.delete(id)
    this.coll.del(id)
    this.event(r, 'deleted')
  }

  runNow(id: string): void {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    this.fire(id)
  }

  private validate(cron: string, timezone: string): void {
    let runs: Date[]
    try {
      const job = new Cron(cron, { timezone, paused: true })
      runs = job.nextRuns(50)
      job.stop()
    } catch (e) {
      throw new HttpError(400, `Invalid cron "${cron}" / timezone "${timezone}": ${e instanceof Error ? e.message : e}`)
    }
    // P4: no routine more often than every 15 minutes (checked over the next 50 runs).
    if (runs.some((d, i) => i > 0 && d.getTime() - runs[i - 1].getTime() < MIN_ROUTINE_INTERVAL_MIN * 60_000))
      throw new HttpError(400, `Routines can run at most every ${MIN_ROUTINE_INTERVAL_MIN} minutes`)
  }

  private save(r: Routine): void {
    this.jobs.get(r.id)?.stop()
    this.jobs.delete(r.id)
    this.arm(r)
    this.coll.put(r)
    this.ctx.hub.publish('routine', r)
  }

  /** Create the cron job (unless paused) and record nextRunAt. */
  private arm(r: Routine): void {
    if (r.paused) {
      r.nextRunAt = null
      return
    }
    const job = new Cron(r.cron, { timezone: r.timezone }, () => this.fire(r.id))
    this.jobs.set(r.id, job)
    r.nextRunAt = job.nextRun()?.getTime() ?? null
  }

  private fire(id: string): void {
    const r = this.get(id)
    const agent = r && this.ctx.agents.get(r.agentId)
    if (!r || !agent) return
    r.lastRunAt = Date.now()
    r.nextRunAt = this.jobs.get(id)?.nextRun()?.getTime() ?? null
    this.coll.put(r)
    this.ctx.hub.publish('routine', r)
    this.event(r, 'fired')
    this.ctx.audit.log('routine_fired', r.agentId, { routineId: r.id, name: r.name })
    if (this.ctx.settings.get().halted) return
    const at = new Date().toLocaleTimeString('en-GB', { timeZone: r.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    void this.ctx.loop
      .sendPrompt({ agentId: r.agentId, messageId: uid(), text: r.prompt, initiator: 'routine', why: `Routine "${r.name}" ran at ${at}`, wrapAs: r.name }).catch((e) => console.warn('[routine] failed to queue turn:', e))
  }

  private event(r: Routine, event: 'created' | 'fired' | 'paused' | 'resumed' | 'deleted'): void {
    const a = this.ctx.agents.get(r.agentId)
    if (a) this.ctx.tx.add(a.id, a.currentSessionId, { kind: 'routine_event', routineId: r.id, name: r.name, event })
  }
}
