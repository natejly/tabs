import { Cron } from 'croner'
import type { Routine } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { HttpError, uid } from './util.js'

type RoutineInput = { name: string; prompt: string; cron: string; timezone?: string }

/** One croner job per active routine. On fire: routine_event + a queued turn. */
export class Scheduler {
  private coll: Coll<Routine>
  private jobs = new Map<string, Cron>()
  constructor(private ctx: Ctx) {
    this.coll = new Coll<Routine>(ctx.db, 'routines')
  }

  list = (agentId?: string): Routine[] => this.coll.list(agentId)
  get = (id: string): Routine | undefined => this.coll.get(id)

  start(): void {
    for (const r of this.list()) this.arm(r)
  }
  stop(): void {
    for (const j of this.jobs.values()) j.stop()
    this.jobs.clear()
  }

  create(agentId: string, i: RoutineInput): Routine {
    const timezone = i.timezone || this.ctx.settings.get().timezone
    this.validate(i.cron, timezone)
    const r: Routine = { id: uid(), agentId, name: i.name, prompt: i.prompt, cron: i.cron, timezone, paused: false, lastRunAt: null, nextRunAt: null }
    this.save(r)
    this.event(r, 'created')
    return r
  }

  update(id: string, patch: Partial<Pick<Routine, 'name' | 'prompt' | 'cron' | 'timezone' | 'paused'>>): Routine {
    const r = this.get(id)
    if (!r) throw new HttpError(404, 'No such routine')
    const next = { ...r, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Routine
    this.validate(next.cron, next.timezone)
    this.save(next)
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
    try {
      new Cron(cron, { timezone, paused: true }).stop()
    } catch (e) {
      throw new HttpError(400, `Invalid cron "${cron}" / timezone "${timezone}": ${e instanceof Error ? e.message : e}`)
    }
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
    void this.ctx.loop.sendPrompt({ agentId: r.agentId, messageId: uid(), text: r.prompt, initiator: 'routine' }).catch((e) => console.warn('[routine] failed to queue turn:', e))
  }

  private event(r: Routine, event: 'created' | 'fired' | 'paused' | 'resumed' | 'deleted'): void {
    const a = this.ctx.agents.get(r.agentId)
    if (a) this.ctx.tx.add(a.id, a.currentSessionId, { kind: 'routine_event', routineId: r.id, name: r.name, event })
  }
}
