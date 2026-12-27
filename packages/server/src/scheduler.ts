import { log } from './log.js';
import { Cron } from 'croner'
import { MIN_ROUTINE_INTERVAL_MIN, type Routine, type RoutineTrigger } from '@boathouse/protocol'
import { proactivityOf } from './agents.js'
import type { Ctx } from './ctx.js'
import { outsideActor } from './actor.js'
import { Coll } from './db.js'
import { deliverDigest, inActiveHours } from './heartbeat.js'
import { checkTrigger, dropSecret, newSecret, pub, type Stored } from './plugins/routines/triggers.js'
import { errMsg, HttpError, uid } from './util.js'

type RoutineInput = { createdBySession?: string; code?: Routine['code']; gate?: string; name: string; prompt: string; reminder?: string; reminderUntrusted?: boolean; cron?: string; timezone?: string; trigger?: RoutineTrigger; /** A copy keeps who set the first one's trigger. What its plugin has against it then shows on the routine (`needs`) and does not refuse the copy. */ triggerBy?: 'owner' | 'bot'; until?: boolean; isolated?: boolean; feed?: string; /** No "New routine" line in the chat: the owner did not make this one. */ silent?: boolean; /** See Stored.internal. */ internal?: boolean }

const CATCH_UP_MS = 12 * 3_600_000

/** Who acted, for the audit row (E26): the route's principal; the device id rides along when a device did it. */
export type Actor = { principal: 'owner' | 'device'; deviceId?: string }
export const actorOf = (c: { get(k: string): unknown }): Actor => {
  const p = c.get('principal') as { kind?: string; deviceId?: string; via?: string } | undefined
  if (p?.kind === 'device') return { principal: 'device', ...(p.deviceId ? { deviceId: p.deviceId } : {}) }
  return { principal: 'owner', ...(p?.via ? { deviceId: p.via } : {}) } // owner-grant device: still the owner, but say which device
}

/** One croner job per active routine. On fire: routine_event + a queued turn. */
export class Scheduler {
  private coll: Coll<Stored>
  private jobs = new Map<string, Cron>()
  private timer?: NodeJS.Timeout
  private caught = new Map<string, number>()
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
    for (const r of rs) { try { this.arm(r) } catch (e) { log.error('scheduler', `[scheduler] routine ${r.id} not armed:`, { extra: errMsg(e) }) } } // that routine stays unarmed; the rest still run
    // P3/P5: heartbeat + digest clock. ponytail: one 60 s tick for all Bots; fine into the hundreds of Bots. Set before catchUp, whose row writes can throw.
    this.timer = setInterval(() => this.tick(), 60_000)
    this.timer.unref()
    this.catchUp(now)
    this.ctx.triggers.tickOnce()
  }

  /**
   * Cron routines whose persisted due time passed while closed or halted (A13: a dropped fire leaves nextRunAt alone, so Resume retries on the next tick).
   * A repeating reminder fires once (the latest), never a burst; fireRoutine reads the persisted nextRunAt as its due time.
   * Any other cron routine fires once if under 12 h overdue, else the owner gets a notice. Each due time is tried once.
   */
  private catchUp(now: number): void {
    if (this.ctx.settings.get().halted) return
    for (const r of this.list()) {
      if (r.state !== 'active' || r.trigger.kind !== 'cron' || r.nextRunAt == null || r.nextRunAt > now || this.caught.get(r.id) === r.nextRunAt) continue
      this.caught.set(r.id, r.nextRunAt)
      if (r.reminder) void this.ctx.triggers.fireRoutine(r.id)
      else if (now - r.nextRunAt < CATCH_UP_MS) this.fire(r.id)
      else {
        this.ctx.triggers.missed(r)
        this.coll.put({ ...r, nextRunAt: this.jobs.get(r.id)?.nextRun()?.getTime() ?? null }) // so the next boot does not report it again
      }
    }
  }

  /** Due heartbeats and digests. `now` is injectable for tests. */
  tick(now = new Date()): void {
    const { ctx } = this
    if (ctx.settings.get().halted) return
    ctx.triggers.tickOnce(now.getTime())
    this.catchUp(now.getTime())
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

  create(agentId: string, i: RoutineInput, by?: Actor): Routine {
    const timezone = i.timezone || this.ctx.settings.timezone()
    const trigger: RoutineTrigger = i.trigger ?? { kind: 'cron', cron: i.cron ?? '' }
    checkTrigger(this.ctx, trigger, timezone, i.triggerBy ? undefined : { agentId, ...(by ? {} : { by: 'bot' as const }) })
    const r: Stored = {
      id: uid(), agentId, name: i.name, prompt: i.prompt, ...(i.reminder ? { reminder: i.reminder } : {}), ...(i.reminder && i.reminderUntrusted ? { reminderUntrusted: true } : {}), cron: trigger.kind === 'cron' ? trigger.cron : '', timezone, paused: false, lastRunAt: null, nextRunAt: null,
      trigger, until: !!i.until, ...(i.isolated ? { isolated: true } : {}), ...(i.code ? { code: i.code } : {}), ...(i.createdBySession ? { createdBySession: i.createdBySession } : {}), ...(i.gate ? { gate: i.gate } : {}), ...(i.feed ? { feed: i.feed } : {}), ...(i.internal ? { internal: true } : {}), state: 'active', lastResult: null, runs: 0, createdAt: Date.now(), promptBy: by ? 'owner' : 'bot', // `by` is only passed by the owner's HTTP routes
      ...(trigger.kind === 'plugin' && (i.triggerBy ?? (by ? 'owner' : 'bot')) === 'bot' ? { triggerBy: 'bot' as const } : {}),
      ...(trigger.kind === 'webhook' ? newSecret(this.ctx) : {}),
    }
    this.save(r)
    if (!i.silent) this.event(r, 'created')
    this.ctx.audit.log('routine_created', agentId, { routineId: r.id, name: r.name, trigger: trigger.kind, cron: r.cron, timezone, ...by })
    return r
  }

  update(id: string, patch: Partial<Pick<Routine, 'name' | 'prompt' | 'reminder' | 'reminderUntrusted' | 'cron' | 'timezone' | 'paused' | 'until'>> & { /** null clears. */ code?: Routine['code'] | null; gate?: string | null; trigger?: RoutineTrigger; pausedBy?: 'halt' }, by?: Actor): Routine {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    const { paused, trigger, cron, pausedBy, code, gate, ...rest } = patch
    const next: Stored = { ...r, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) }
    if (code !== undefined) code === null ? delete next.code : (next.code = code)
    if (gate !== undefined) gate === null ? delete next.gate : (next.gate = gate)
    if (rest.prompt !== undefined) next.promptBy = by ? 'owner' : 'bot' // whoever wrote the prompt last; a schedule, name or pause change leaves it
    const t: RoutineTrigger | undefined = trigger ?? (cron !== undefined && r.trigger.kind === 'cron' ? { kind: 'cron', cron } : undefined)
    if (t) {
      next.trigger = t
      next.cron = t.kind === 'cron' ? t.cron : ''
      if (t.kind === 'webhook' && r.trigger.kind !== 'webhook') Object.assign(next, newSecret(this.ctx))
      if (t.kind !== 'webhook') dropSecret(next)
      if (t.kind === 'plugin' && !by) next.triggerBy = 'bot'
      else delete next.triggerBy
    }
    if (paused !== undefined && next.state !== 'done') next.state = paused ? 'paused' : 'active'
    if (paused !== undefined) { if (paused && pausedBy) next.pausedBy = pausedBy; else delete next.pausedBy; next.errStreak = 0 } // any explicit pause/resume replaces the tag of an automatic one, and its error count starts again
    next.paused = next.state !== 'active'
    if (t || next.timezone !== r.timezone || (r.state !== 'active' && next.state === 'active')) checkTrigger(this.ctx, next.trigger, next.timezone, t && { agentId: r.agentId, ...(by ? {} : { by: 'bot' as const }) })
    this.save(next)
    this.ctx.audit.log('routine_updated', r.agentId, { routineId: r.id, patch: { ...patch, ...(trigger ? { trigger: trigger.kind } : {}) }, ...by })
    if (next.state !== r.state && next.state !== 'done') this.event(next, next.paused ? 'paused' : 'resumed')
    if (next.pausedBy !== r.pausedBy) this.ctx.triggers.syncPaused(id)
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
    for (const p of this.ctx.plugins?.list() ?? []) { try { p.onRoutineRemove?.(this.ctx, id) } catch (e) { log.error('plugin', `[plugin ${p.id}] onRoutineRemove failed: ${errMsg(e)}`) } }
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
    if (!r.internal) this.ctx.hub.publish('routine', pub(this.ctx, r)) // owner-facing views (renderer, iOS) only hear about routines the owner can see
  }

  /** Arm the trigger (unless paused or done) and record nextRunAt. */
  private arm(r: Stored): void {
    outsideActor(() => this.armJob(r)) // the timers outlive the request that armed them: later firings are not that request's device
  }
  private armJob(r: Stored): void {
    r.nextRunAt = null
    this.ctx.triggers.disarm(r.id)
    if (r.state !== 'active') return
    if (r.trigger.kind === 'once') {
      r.nextRunAt = r.trigger.at
      this.ctx.triggers.armOnce(r)
    } else if (r.trigger.kind === 'cron') {
      const job = new Cron(r.trigger.cron, { timezone: r.timezone, unref: true }, () => this.onCron(r.id))
      this.jobs.set(r.id, job)
      r.nextRunAt = job.nextRun()?.getTime() ?? null
    }
  }

  /** A croner slot fired. If the run is busy the fire is queued and nextRunAt stays at this slot, so mark it taken or catchUp would queue it a second time. */
  private onCron(id: string): void {
    const at = this.get(id)?.nextRunAt
    if (at != null && !this.ctx.settings.get().halted) this.caught.set(id, at) // halted: the fire is dropped and Resume must still retry the slot
    this.fire(id)
  }

  private fire(id: string, manual = false): void {
    const r = this.get(id)
    if (!r || (!this.ctx.agents.get(r.agentId) && !this.ctx.plugins.threadDriver(r.agentId))) return
    // Bot routines run isolated; thread routines hand their prompt to the owning driver. fireRoutine handles overlap, pauses, halt and errors.
    void this.ctx.triggers.fireRoutine(id, undefined, { manual })
  }

  private event(r: Routine, event: 'created' | 'fired' | 'paused' | 'resumed' | 'deleted' | 'done'): void {
    if ((r as Stored).internal && (event === 'created' || event === 'deleted')) return
    const a = this.ctx.agents.get(r.agentId)
    if (a) this.ctx.tx.add(a.id, a.currentSessionId, { kind: 'routine_event', routineId: r.id, name: r.name, event })
  }
}
