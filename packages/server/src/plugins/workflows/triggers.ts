import crypto from 'node:crypto'
import type { WorkflowRun, WorkflowTriggerKind, WorkflowTriggerView } from '@boathouse/protocol'
import { WORKFLOW_TERMINAL } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { clientKey } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { localMinutes, toMinutes } from '../../hours.js'
import { log } from '../../log.js'
import { open, seal } from '../../secrets.js'
import { errMsg, HttpError } from '../../util.js'
import * as issues from '../issues/service.js'
import { listPrs } from '../pulls/pulls.js'
import { admit, hookClock, MAX_BODY, refuse, type Refusal } from '../routines/hookgate.js'
import { readCapped } from '../routines/hookroute.js'
import { newSecret } from '../routines/triggers.js'
import { dur, type Engine, type WorkflowDef } from './engine.js'
import { KINDS, MIN_EVERY, triggersOf } from './triggerdefs.js'

export { KINDS, MIN_EVERY, triggersOf }
export const POLL_MS = 5 * 60_000
/** At most this many unfinished triggered runs of one workflow: a flood waits or is refused. */
export const MAX_OPEN = 20
const PER_POLL = 5

/** The owner's switches per workflow: when each was turned on, and what the timers last did. */
interface State { id: string; on: Partial<Record<WorkflowTriggerKind, number>>; last?: number; day?: string; polled?: Partial<Record<'issues' | 'pulls', number>>; webhookDigest?: string; webhookSealed?: string }
const states = (ctx: Ctx) => ctx.store<State>('workflow_triggers')

export interface Found { url: string; title: string; createdAt: string }
/** Test seam: the same lists the Issues and Pull requests pages read. */
export const sources: Record<'issues' | 'pulls', (ctx: Ctx) => Promise<Found[]>> = {
  issues: async (ctx) => (await issues.list(ctx, { state: 'open', involvement: 'all', sort: 'created' })).entries,
  pulls: async (ctx) => { const l = await listPrs(ctx, 'open'); return [...l.review, ...l.authored, ...l.others] },
}

export interface Defs { latest(name: string): WorkflowDef | undefined }
/** The date in the owner's zone (Settings), as routines count it. */
const day = (d: Date, tz: string): string => { try { return d.toLocaleDateString('en-CA', { timeZone: tz }) } catch { return d.toLocaleDateString('en-CA') } }
const openRuns = (engine: Engine, workflow: string): number => engine.list().filter((r) => r.workflow === workflow && r.trigger && !WORKFLOW_TERMINAL.includes(r.status)).length

function fire(engine: Engine, workflow: string, kind: WorkflowTriggerKind, key: string, input: unknown): WorkflowRun | undefined {
  try { return engine.start(workflow, input, { key, trigger: kind }) } catch (e) { log.error('plugin', `[workflows] ${kind} trigger of ${workflow}: ${errMsg(e)}`); return undefined }
}

/** Schedules and the issue and pull request polls, from the workflows tick. */
export async function tickTriggers(ctx: Ctx, engine: Engine, defs: Defs, now = Date.now()): Promise<void> {
  if (!engine.enabled() || ctx.settings.get().halted) return
  for (const row of states(ctx).list()) {
    const t = defs.latest(row.id)?.triggers
    if (!t) continue
    const full = () => openRuns(engine, row.id) >= MAX_OPEN
    if (t.every !== undefined && row.on.every && now - (row.last ?? row.on.every) >= dur(t.every)) {
      states(ctx).put({ ...states(ctx).get(row.id)!, last: now })
      if (!full()) fire(engine, row.id, 'every', `every:${now}`, { trigger: 'every', at: now })
    }
    const d = new Date(now), tz = ctx.settings.timezone()
    if (t.daily && row.on.daily && states(ctx).get(row.id)!.day !== day(d, tz) && localMinutes(d, tz) >= toMinutes(t.daily)) {
      states(ctx).put({ ...states(ctx).get(row.id)!, day: day(d, tz) })
      if (!full()) fire(engine, row.id, 'daily', `daily:${day(d, tz)}`, { trigger: 'daily', at: now })
    }
    for (const kind of ['issues', 'pulls'] as const) {
      const since = row.on[kind]
      const cur = states(ctx).get(row.id)!
      if (!t[kind] || !since || now - (cur.polled?.[kind] ?? 0) < POLL_MS) continue
      states(ctx).put({ ...cur, polled: { ...cur.polled, [kind]: now } })
      let found: Found[]
      try { found = await sources[kind](ctx) } catch (e) { log.error('plugin', `[workflows] ${kind} trigger of ${row.id}: ${errMsg(e)}`); continue }
      if (!states(ctx).get(row.id)?.on[kind] || !engine.enabled() || ctx.settings.get().halted) continue // switched off while the list loaded
      const ran = new Set(engine.list().filter((r) => r.workflow === row.id).map((r) => r.key))
      const fresh = found.filter((f) => Date.parse(f.createdAt) > since && !ran.has(`${kind}:${f.url}`)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      for (const f of fresh.slice(0, PER_POLL)) if (!full()) fire(engine, row.id, kind, `${kind}:${f.url}`, { trigger: kind, url: f.url, title: f.title.slice(0, 300) })
    }
  }
}

/** The owner's switch. Turning on counts from now: nothing that is already there fires. Turning the webhook off drops its secret. */
export function setTrigger(ctx: Ctx, defs: Defs, workflow: string, kind: WorkflowTriggerKind, on: boolean, now = Date.now()): void {
  const t = defs.latest(workflow)?.triggers
  if (on && !t?.[kind]) throw new HttpError(404, `"${workflow}" declares no ${kind} trigger.`)
  const s: State = states(ctx).get(workflow) ?? { id: workflow, on: {} }
  if (on) {
    s.on[kind] = now
    if (kind === 'every') s.last = now
    if (kind === 'daily') { const d = new Date(now), tz = ctx.settings.timezone(); if (localMinutes(d, tz) >= toMinutes(t!.daily!)) s.day = day(d, tz); else delete s.day }
    if (kind === 'webhook' && !s.webhookSealed) Object.assign(s, newSecret(ctx))
  } else {
    delete s.on[kind]
    if (kind === 'webhook') { delete s.webhookDigest; delete s.webhookSealed }
  }
  states(ctx).put(s)
  ctx.audit.log('workflow_trigger_set', undefined, { workflow, kind, on })
}

export function triggerViews(ctx: Ctx, defs: Defs, names: string[]): WorkflowTriggerView[] {
  return [...new Set(names)].flatMap((workflow) => {
    const t = defs.latest(workflow)?.triggers, s = states(ctx).get(workflow)
    return KINDS.filter((k) => t?.[k] !== undefined).map((kind) => ({
      workflow, kind, on: !!s?.on[kind],
      ...(kind === 'every' || kind === 'daily' ? { detail: String(t![kind]) } : {}),
      ...(kind === 'webhook' && s?.on.webhook && s.webhookSealed ? { path: `/hooks/workflows/${encodeURIComponent(workflow)}?k=${open(ctx.cfg.dataRoot, s.webhookSealed)}` } : {}),
    }))
  })
}

const DELIVERY_ID = ['x-github-delivery', 'x-gitlab-event-uuid', 'x-gitea-delivery', 'idempotency-key', 'x-delivery-id']

/** `POST /hooks/workflows/:name?k=<secret>`, before owner auth like a routine's hook and through the same gate. */
export function triggerHookRoutes(app: Hono, ctx: Ctx, get: () => { engine: Engine; defs: Defs } | undefined): void {
  app.post('/hooks/workflows/:name', async (c) => {
    const src = clientKey(c), now = hookClock.now(), name = c.req.param('name')
    const no = (x: Refusal) => c.json({ error: x.error }, x.status, x.retry ? { 'Retry-After': String(x.retry) } : undefined)
    const at = get()
    const find = () => {
      const s = states(ctx).get(name)
      return at?.engine.enabled() && s?.on.webhook && at.defs.latest(name)?.triggers?.webhook ? { id: `workflow:${name}`, webhookDigest: s.webhookDigest, trigger: { kind: 'webhook' as const } } : undefined
    }
    const g = admit(ctx, { id: `workflow:${name}`, k: c.req.query('k') ?? '', src, find }, now)
    if (!g.ok) return no(g.refusal)
    if (ctx.settings.get().halted) return no(refuse(ctx, src, { reason: 'disabled', status: 503, error: 'disabled' }))
    const tooLarge = () => no(refuse(ctx, src, { reason: 'too_large', status: 413, error: 'payload too large' }))
    if (Number(c.req.header('content-length') ?? 0) > MAX_BODY) return tooLarge()
    const raw = await readCapped(c.req.raw, MAX_BODY)
    if (raw === null) return tooLarge()
    const id = DELIVERY_ID.map((h) => c.req.header(h)).find(Boolean)
    // With no delivery id, the same body within the same minute is one delivery.
    const key = `webhook:${id ? id.slice(0, 120) : `${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32)}:${Math.floor(now / 60_000)}`}`
    const engine = at!.engine
    if (openRuns(engine, name) >= MAX_OPEN && !engine.list().some((r) => r.workflow === name && r.key === key)) return no(refuse(ctx, src, { reason: 'rate_limited', status: 429, error: 'too many runs are open', retry: 60 }))
    let body: unknown = raw
    try { body = JSON.parse(raw) } catch { /* plain text */ }
    if (!fire(engine, name, 'webhook', key, { trigger: 'webhook', body })) return c.json({ error: 'could not start' }, 409)
    return c.json({ ok: true }, 202)
  })
}
