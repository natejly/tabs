import { log } from './log.js';
import { Cron } from 'croner'
import { MIN_ROUTINE_INTERVAL_MIN, type Routine, type RoutineTrigger } from '@boathouse/protocol'
import { proactivityOf } from './agents.js'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { deliverDigest, inActiveHours } from './heartbeat.js'
import { checkTrigger, dropSecret, newSecret, pub, type Stored } from './plugins/routines/triggers.js'
import { HttpError, uid } from './util.js'

type RoutineInput = { name: string; prompt: string; reminder?: string; reminderUntrusted?: boolean; cron?: string; timezone?: string; trigger?: RoutineTrigger; until?: boolean; isolated?: boolean }

const CATCH_UP_MS = 12 * 3_600_000

/** One croner job per active routine. On fire: routine_event + a queued turn. */
export class Scheduler {
  private coll: Coll<Stored>
  private jobs = new Map<string, Cron>()
  private timer?: NodeJS.Timeout
  constructor(private ctx: Ctx) {
    this.coll = new Coll<Stored>(ctx.db, 'routines')
  }

  list = (agentId?: string): Stored[] => this.coll.list(agentId)
  get = (id: string): Stored | undefined => this.coll.get(id)

  start(): void {
    const now = this.ctx.triggers.now()
    clearInterval(this.timer) // a repeated start() must not leak timers or jobs
    for (const j of this.jobs.values()) j.stop()
    this.jobs.clear()
    const rs = this.list()
    // A repeating reminder missed while closed fires once (the latest), never a burst; fireRoutine reads the persisted nextRunAt as its due time.
    // Any other cron routine fires once if under 12 h overdue, else the owner gets a notice.
    const missed = rs.filter((r) => r.state === 'active' && r.trigger.kind === 'cron' && r.nextRunAt != null && r.nextRunAt <= now).map((r) => [r.id, now - r.nextRunAt!] as const)
    for (const r of rs) this.arm(r)
    for (const [id, late] of missed) {
      const r = this.get(id)!
      if (r.reminder) void this.ctx.triggers.fireRoutine(id)
      else if (late < CATCH_UP_MS) this.fire(id)
      else {
        const a = this.ctx.agents.get(r.agentId)
        if (a) this.ctx.tx.add(a.id, a.currentSessionId, { kind: 'notice', text: `Routine "${r.name}" was due while the app was closed and was skipped.` })
        this.coll.put({ ...r, nextRunAt: this.jobs.get(id)?.nextRun()?.getTime() ?? null }) // so the next boot does not report it again
      }
    }
    // P3/P5: heartbeat + digest clock. ponytail: one 60 s tick for all Bots; fine into the hundreds of Bots.
    this.timer = setInterval(() => this.tick(), 60_000)
    this.timer.unref()
    this.ctx.triggers.tickOnce()
  }

  /** Due heartbeats and digests. `now` is injectable for tests. */
  tick(now = new Date()): void {
    const { ctx } = this
    if (ctx.settings.get().halted) return
    ctx.triggers.tickOnce(now.getTime())
    const tz = ctx.settings.timezone()
    for (const a of ctx.agents.list()) {
      if (a.kind !== 'bot') continue
      const p = proactivityOf(a)
      const due = now.getTime() - (a.lastHeartbeatAt ?? 0) >= Math.max(30, p.heartbeat.everyMinutes) * 60_000
      if (p.heartbeat.enabled && due && inActiveHours(now, tz, p.activeHours) && !ctx.usage.isPaused(a.id)) void ctx.loop.heartbeat(a.id).catch((e) => log.warn('heartbeat', '[heartbeat]', { extra: e }))
      deliverDigest(ctx, a, now)
    }
  }

  stop(): void {
    clearInterval(this.timer)
    for (const j of this.jobs.values()) j.stop()
    this.jobs.clear()
    this.ctx.triggers.stop()
  }

  create(agentId: string, i: RoutineInput): Routine {
    const timezone = i.timezone || this.ctx.settings.timezone()
    const trigger: RoutineTrigger = i.trigger ?? { kind: 'cron', cron: i.cron ?? '' }
    checkTrigger(this.ctx, trigger, timezone)
    const r: Stored = {
      id: uid(), agentId, name: i.name, prompt: i.prompt, ...(i.reminder ? { reminder: i.reminder } : {}), ...(i.reminder && i.reminderUntrusted ? { reminderUntrusted: true } : {}), cron: trigger.kind === 'cron' ? trigger.cron : '', timezone, paused: false, lastRunAt: null, nextRunAt: null,
      trigger, until: !!i.until, ...(i.isolated ? { isolated: true } : {}), state: 'active', lastResult: null, runs: 0, createdAt: Date.now(),
      ...(trigger.kind === 'webhook' ? newSecret(this.ctx) : {}),
    }
    this.save(r)
    this.event(r, 'created')
    this.ctx.audit.log('routine_created', agentId, { routineId: r.id, name: r.name, trigger: trigger.kind, cron: r.cron, timezone })
    return r
  }

  update(id: string, patch: Partial<Pick<Routine, 'name' | 'prompt' | 'reminder' | 'reminderUntrusted' | 'cron' | 'timezone' | 'paused' | 'until'>> & { trigger?: RoutineTrigger }): Routine {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    const { paused, trigger, cron, ...rest } = patch
    const next: Stored = { ...r, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) }
    const t: RoutineTrigger | undefined = trigger ?? (cron !== undefined && r.trigger.kind === 'cron' ? { kind: 'cron', cron } : undefined)
    if (t) {
      next.trigger = t
      next.cron = t.kind === 'cron' ? t.cron : ''
      if (t.kind === 'webhook' && r.trigger.kind !== 'webhook') Object.assign(next, newSecret(this.ctx))
      if (t.kind !== 'webhook') dropSecret(next)
    }
    if (paused !== undefined && next.state !== 'done') next.state = paused ? 'paused' : 'active'
    next.paused = next.state !== 'active'
    if (t || next.timezone !== r.timezone || (r.state !== 'active' && next.state === 'active')) checkTrigger(this.ctx, next.trigger, next.timezone)
    this.save(next)
    this.ctx.audit.log('routine_updated', r.agentId, { routineId: r.id, patch: { ...patch, ...(trigger ? { trigger: trigger.kind } : {}) } })
    if (next.state !== r.state && next.state !== 'done') this.event(next, next.paused ? 'paused' : 'resumed')
    return next
  }

  /** Save an already-built routine (the trigger runtime's writes), optionally with a transcript event. */
  put(r: Stored, event?: 'done'): void {
    r.paused = r.state !== 'active'
    this.save(r)
    if (event) this.event(r, event)
  }

  remove(id: string): void {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    this.jobs.get(id)?.stop()
    this.jobs.delete(id)
    this.ctx.triggers.disarm(id)
    this.coll.del(id)
    this.event(r, 'deleted')
  }

  runNow(id: string): void {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    this.fire(id, true)
  }

  validate(cron: string, timezone: string): void {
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

  private save(r: Stored): void {
    this.jobs.get(r.id)?.stop()
    this.jobs.delete(r.id)
    this.arm(r)
    this.coll.put(r)
    this.ctx.hub.publish('routine', pub(this.ctx, r))
  }

  /** Arm the trigger (unless paused or done) and record nextRunAt. */
  private arm(r: Stored): void {
    r.nextRunAt = null
    this.ctx.triggers.disarm(r.id)
    if (r.state !== 'active') return
    if (r.trigger.kind === 'once') {
      r.nextRunAt = r.trigger.at
      this.ctx.triggers.armOnce(r)
    } else if (r.trigger.kind === 'cron') {
      const job = new Cron(r.trigger.cron, { timezone: r.timezone }, () => this.fire(r.id))
      this.jobs.set(r.id, job)
      r.nextRunAt = job.nextRun()?.getTime() ?? null
    }
  }

  private fire(id: string, manual = false): void {
    const r = this.get(id)
    const agent = r && this.ctx.agents.get(r.agentId)
    if (!r || !agent) return
    // Everything but a plain cron routine (and every reminder) runs as an isolated quiet run.
    if (r.trigger.kind !== 'cron' || r.until || r.reminder || r.isolated) return void this.ctx.triggers.fireRoutine(id, undefined, { manual })
    if (!manual && this.ctx.usage.isPaused(agent.id)) {
      this.coll.put({ ...r, nextRunAt: this.jobs.get(id)?.nextRun()?.getTime() ?? null, lastResult: { at: Date.now(), outcome: 'rejected', text: 'skipped (budget)' } })
      return void this.ctx.audit.log('trigger_dropped', agent.id, { routineId: r.id, reason: 'usage_paused' })
    }
    r.lastRunAt = Date.now()
    r.nextRunAt = this.jobs.get(id)?.nextRun()?.getTime() ?? null
    this.coll.put(r)
    this.ctx.hub.publish('routine', r)
    this.event(r, 'fired')
    this.ctx.audit.log('routine_fired', r.agentId, { routineId: r.id, name: r.name })
    if (this.ctx.settings.get().halted) return
    const at = new Date().toLocaleTimeString('en-GB', { timeZone: r.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    void this.ctx.loop
      .sendPrompt({ agentId: r.agentId, messageId: uid(), text: r.prompt, initiator: 'routine', why: `Routine "${r.name}" ran at ${at}`, wrapAs: r.name }).catch((e) => log.warn('routine', '[routine] failed to queue turn:', { extra: e }))
  }

  private event(r: Routine, event: 'created' | 'fired' | 'paused' | 'resumed' | 'deleted' | 'done'): void {
    const a = this.ctx.agents.get(r.agentId)
    if (a) this.ctx.tx.add(a.id, a.currentSessionId, { kind: 'routine_event', routineId: r.id, name: r.name, event })
  }
}
