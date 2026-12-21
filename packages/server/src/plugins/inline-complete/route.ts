import { createHash } from 'node:crypto'
import type { Hono } from 'hono'
import type { ProviderInfo } from '@boathouse/protocol'
import { z } from 'zod'
import { denyCli, denyNonOwner } from '../../auth.js'
import { BudgetError, HaltedError, type Completion } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { allProviders } from '../../providers/keys.js'
import { log } from '../../log.js'
import { runFilters, DEFAULT_NEVER_IN } from './filters.js'
import { Flights, isAbort } from './flight.js'
import { buildRows, chooseModel, suggestModel, type ModelRow } from './models.js'
import { postProcess, systemFor, trimAfter, trimBefore } from './prompt.js'
import { dailyUsdOf, DEFAULT_DAILY_USD, SOURCE, Spend } from './spend.js'
import { Stats } from './stats.js'

export const ID = 'inline-complete'
export const TIMEOUT_MS = 2500
const MODELS_TTL_MS = 5000

export const SURFACES = ['editor', 'composer', 'coding-composer', 'terminal'] as const
export const bodySchema = z.object({
  streamId: z.string().min(1).max(80),
  surface: z.enum(SURFACES),
  mode: z.enum(['line', 'next-prompt']),
  prefix: z.string().max(6000),
  suffix: z.string().max(3000),
  path: z.string().max(1000).optional(),
  language: z.string().max(40).optional(),
  recent: z.array(z.string().max(400)).max(2).optional(),
  maxLines: z.number().int().min(1).max(3),
}).strict()
export type Body = z.infer<typeof bodySchema>
const testSchema = z.object({ model: z.string().min(1).max(200) }).strict()

export type Paused = 'off' | 'slow' | 'cap' | 'budget'
export type Outcome =
  | { status: 200; body: { text: string; model: string; strategy: string; ms: number } }
  | { status: 204 }
  | { status: 429; body: { paused: Paused; until?: number } }

export interface Clock {
  now(): number
  /** Calls `fn` after `ms`; returns the canceller. */
  after(ms: number, fn: () => void): () => void
}
export const realClock: Clock = { now: Date.now, after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) } }

export interface Deps {
  providers?: (ctx: Ctx) => Promise<ProviderInfo[]>
  clock?: Clock
}

class TimeoutError extends Error { constructor() { super('timeout'); this.name = 'TimeoutError' } }

const SAMPLE = { prefix: 'function add(a, b) {\n  return a + b\n}\n\nfunction subtract(a, b) {\n  return', suffix: '\n}\n' }

/** Everything a request needs, built once per context. Tests build their own with fakes. */
export function createEngine(ctx: Ctx, deps: Deps = {}) {
  const clock = deps.clock ?? realClock
  const listProviders = deps.providers ?? ((c: Ctx) => allProviders(c))
  const stats = new Stats()
  const flights = new Flights()
  const spend = new Spend(ctx, clock)
  let rowsMemo: { at: number; rows: ModelRow[] } | undefined

  const setting = (key: string): unknown => ctx.settings.pluginSetting(ID, key)
  const rows = async (): Promise<ModelRow[]> => {
    const at = clock.now()
    if (rowsMemo && at - rowsMemo.at < MODELS_TTL_MS && at >= rowsMemo.at) return rowsMemo.rows
    const r = buildRows(ctx, await listProviders(ctx).catch(() => []))
    rowsMemo = { at, rows: r }
    return r
  }
  const dailyUsd = (): number => dailyUsdOf(setting('dailyUsd') ?? DEFAULT_DAILY_USD)
  const off = (surface: Body['surface']): boolean => (surface === 'editor' ? setting('editors') === false : surface === 'terminal' ? false : setting('composers') === false)

  /** A call under the abort signal and the 2.5 s timeout. */
  async function callModel(req: { model: string; prompt: string; suffix: string; system: string; maxTokens: number; stop: string[] }, signal: AbortSignal): Promise<Completion & { strategy?: string }> {
    const complete = ctx.claude.complete
    if (!complete) throw new Error('no complete')
    const ctl = new AbortController()
    const onAbort = () => ctl.abort()
    if (signal.aborted) ctl.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
    let cancel = (): void => {}
    const timer = new Promise<never>((_, rej) => { cancel = clock.after(TIMEOUT_MS, () => { rej(new TimeoutError()); ctl.abort() }) })
    try {
      return await Promise.race([complete.call(ctx.claude, { ...req, source: SOURCE, signal: ctl.signal }), timer])
    } finally {
      cancel()
      signal.removeEventListener('abort', onAbort)
    }
  }

  /** Budget and halt refusals are silent: `429`. Anything else a client throws is "nothing to show". */
  const failure = (e: unknown): Outcome => {
    if (e instanceof BudgetError) return { status: 429, body: { paused: 'budget', until: spend.until() } }
    if (e instanceof HaltedError) return { status: 429, body: { paused: 'off' } }
    return { status: 204 }
  }

  async function complete(body: Body, parent?: AbortSignal): Promise<Outcome> {
    if (off(body.surface)) return { status: 429, body: { paused: 'off' } }
    const all = await rows()
    const chosen = chooseModel(all, setting('model'))
    if (!chosen.model) return { status: 429, body: { paused: 'off' } }
    const model = chosen.model
    if (stats.slow(model)) return { status: 429, body: { paused: 'slow' } }
    if (spend.paused(dailyUsd())) return { status: 429, body: { paused: 'cap', until: spend.until() } }
    if (ctx.usage.check(undefined, { source: SOURCE, model })) return { status: 429, body: { paused: 'budget', until: spend.until() } }
    const f = runFilters(ctx, { prefix: body.prefix, suffix: body.suffix, path: body.path, neverIn: String(setting('neverIn') ?? DEFAULT_NEVER_IN) })
    if (f.drop) return { status: 204 }
    if (body.mode === 'next-prompt' && !body.recent?.length) return { status: 204 }

    const prefix = trimBefore(f.prefix), suffix = trimAfter(f.suffix)
    const maxLines = Math.min(body.maxLines, setting('lines') === 'one' ? 1 : 2) // the owner's `lines` caps what the client asked for
    const key = createHash('sha256').update(JSON.stringify([prefix.slice(-400), suffix.slice(0, 100), model, body.mode, maxLines])).digest('hex')
    const flight = flights.begin(body.streamId, parent)
    const t0 = clock.now()
    try {
      const out = await flights.join(key, flight.signal, (sig) => {
        const call = callModel({ model, prompt: prefix, suffix, system: systemFor(body.mode), maxTokens: body.surface === 'editor' ? 64 : 48, stop: ['\n\n'] }, sig)
        return call.then((r) => { stats.record(model, clock.now() - t0, true); return r }, (e) => { if (!isAbort(e)) stats.record(model, clock.now() - t0, false); throw e })
      })
      if (flight.signal.aborted) return { status: 204 }
      const text = postProcess(out.text, { prefix, suffix, maxLines, mode: body.mode, truncated: out.truncated })
      const ms = clock.now() - t0
      log.debug('inline-complete', 'answered', { surface: body.surface, chars: text.length, strategy: out.strategy ?? 'chat', ms })
      if (!text) return { status: 204 }
      return { status: 200, body: { text, model, strategy: out.strategy ?? 'chat', ms } }
    } catch (e) {
      if (flight.signal.aborted || isAbort(e)) return { status: 204 }
      return failure(e)
    } finally {
      flight.end()
      spend.forget()
    }
  }

  /** "Test this model": one fixed sample through the same client path, no filters, in the ledger and the cap. */
  async function test(model: string): Promise<{ ok: boolean; ms: number; strategy?: string; truncated?: boolean; error?: string }> {
    const row = (await rows()).find((r) => r.id === model)
    if (!row || row.speed === 'unsupported') return { ok: false, ms: 0, error: row?.reason ?? 'unsupported' }
    if (spend.paused(dailyUsd())) return { ok: false, ms: 0, error: 'cap' }
    const t0 = clock.now()
    try {
      const out = await callModel({ model, prompt: SAMPLE.prefix, suffix: SAMPLE.suffix, system: systemFor('line'), maxTokens: 64, stop: ['\n\n'] }, new AbortController().signal)
      const ms = clock.now() - t0
      stats.measured(model, ms, true)
      return { ok: true, ms, strategy: out.strategy ?? 'chat', truncated: out.truncated }
    } catch (e) {
      const ms = clock.now() - t0
      stats.measured(model, ms, false)
      return { ok: false, ms, error: e instanceof BudgetError ? 'budget' : e instanceof TimeoutError ? 'timeout' : 'failed' }
    } finally {
      spend.forget()
    }
  }

  async function models() {
    const all = await rows()
    const chosen = chooseModel(all, setting('model'))
    const sug = suggestModel(all)
    const s = spend.today()
    const cap = dailyUsd()
    const paused: Paused | undefined = !chosen.model ? 'off' : stats.slow(chosen.model) ? 'slow' : spend.paused(cap) ? 'cap' : undefined
    return {
      items: all.map((r) => (chosen.auto && r.id === chosen.model ? { ...r, auto: true as const } : r)),
      ...(chosen.auto && chosen.model ? { auto: chosen.model } : {}),
      ...(sug ? { suggest: sug.id } : {}),
      usage: { calls: s.calls, usd: s.usd, capUsd: cap, ...(paused ? { paused } : {}) },
    }
  }

  return { complete, test, models, stats, flights, spend, forgetModels: () => { rowsMemo = undefined } }
}
export type Engine = ReturnType<typeof createEngine>

const send = (c: { body(d: null, s: 204): Response; json(b: unknown, s?: 200 | 429): Response }, o: Outcome): Response =>
  o.status === 204 ? c.body(null, 204) : c.json(o.body, o.status)

/** The routes. Every handler is owner-only and refuses the `tabs` command's token. */
export function mountRoutes(app: Hono, ctx: Ctx, engine: Engine = createEngine(ctx)): void {
  const guard = (c: Parameters<typeof denyNonOwner>[0]): Response | undefined => denyNonOwner(c) ?? denyCli(c)
  app.post('/api/complete', async (c) => {
    const no = guard(c); if (no) return no
    const b = bodySchema.safeParse(await c.req.json().catch(() => null))
    if (!b.success) return c.json({ error: 'Send { streamId, surface, mode, prefix, suffix, maxLines }' }, 400)
    return send(c as never, await engine.complete(b.data, c.req.raw.signal))
  })
  app.get('/api/complete/models', async (c) => {
    const no = guard(c); if (no) return no
    return c.json(await engine.models())
  })
  app.post('/api/complete/test', async (c) => {
    const no = guard(c); if (no) return no
    const b = testSchema.safeParse(await c.req.json().catch(() => null))
    if (!b.success) return c.json({ error: 'Send { model }' }, 400)
    return c.json(await engine.test(b.data.model))
  })
}
