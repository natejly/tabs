import type { OnboardingStatus } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet } from '../../db.js'
import { log } from '../../log.js'
import { errMsg, HttpError } from '../../util.js'
import { accounts } from '../google/client.js'
import { mem, OWNER } from '../optmem/optmem.js'
import type { PluginManifest } from '../types.js'
import { onProvidersChanged } from '../../providers/keys.js'
import { rawCtx } from '../../rawctx.js'
import { hasModelRoute, refreshRoutes, routeModel } from './models.js'
import { isStep, parse, settle, type Existing, type Progress } from './state.js'

type Row = Progress & { id: string }
const store = (ctx: Ctx) => ctx.store<Row>('onboarding')
const save = (ctx: Ctx, p: Progress) => store(ctx).put({ id: 'state', ...p })

const existing = (ctx: Ctx): Existing => {
  const bots = ctx.agents.list().filter((a) => a.kind === 'bot')
  return {
    messages: ctx.agents.list().some((a) => ctx.tx.count(a.id) > 0),
    extraBots: bots.length > 1,
    ownerMemory: mem(ctx).list(OWNER).length > 0,
    settings: kvGet(ctx.db, 'settings') !== undefined,
    accounts: accounts(ctx).list().length > 0,
    phone: ctx.store<{ platform?: string; revokedAt?: number }>('devices').list().some((d) => d.platform === 'ios' && !d.revokedAt), // same test as devices' hasPhone, without importing the plugin
  }
}

/** Decide once per data root, then persist; a later message or setting never flips it. */
const load = (ctx: Ctx): Progress => {
  const row = store(ctx).get('state')
  const p = parse(row as Record<string, unknown> | undefined)
  if (p.checked) return p
  const next = settle(p, !!row, existing(ctx), Date.now())
  save(ctx, next)
  return next
}

const status = (ctx: Ctx): OnboardingStatus => {
  const p = load(ctx)
  return {
    show: !p.done, done: p.done, phoneDone: p.phoneDone, wizardStep: p.wizardStep, wizardSkipped: p.wizardSkipped,
    detected: { models: hasModelRoute(ctx) },
  }
}

const onboarding: PluginManifest = {
  id: 'onboarding',
  name: 'Onboarding',
  icon: 'sparkles',
  version: '2.0.0',
  description: 'First-run setup: where the owner got to, and whether this data root is new',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  hidden: true,
  defaultEnabled: false,
  collections: ['onboarding'],
  // Keep the connected-route cache fresh (start, key or sign-in change, every 20 s) and feed the settings model fallback from it.
  start: (ctx) => {
    let dead = false
    const refresh = () => { if (!dead) void refreshRoutes(ctx) }
    refresh()
    const timer = setInterval(refresh, 20_000); timer.unref()
    const off = onProvidersChanged((c) => { if (rawCtx(c) === rawCtx(ctx)) refresh() })
    ctx.settings.routeFallback = () => routeModel(ctx)
    return () => { dead = true; clearInterval(timer); off(); ctx.settings.routeFallback = undefined }
  },
  halt: () => 0, // no runs of its own
  routes: (app, ctx) => {
    load(ctx) // boot: decide before any chat exists
    app.get('/api/onboarding', (c) => c.json(status(ctx)))
    // Position survives a quit: the desktop writes it on every step.
    app.post('/api/onboarding/progress', async (c) => {
      const b = await c.req.json().catch(() => ({})) as { step?: unknown; skipped?: unknown }
      const cur = load(ctx)
      if (cur.done) return c.json(status(ctx))
      if (b.step !== undefined && !isStep(b.step)) throw new HttpError(400, 'unknown step')
      const skipped = Array.isArray(b.skipped) ? [...new Set(b.skipped.filter(isStep))] : cur.wizardSkipped
      save(ctx, { ...cur, wizardStep: b.step ?? cur.wizardStep, wizardSkipped: skipped })
      return c.json(status(ctx))
    })
    // "Run setup again": back to Welcome. phoneDone stays: pairing is not repeated.
    app.post('/api/onboarding/reset', (c) => {
      save(ctx, { ...load(ctx), done: false, wizardStep: 'welcome', wizardSkipped: [] })
      return c.json(status(ctx))
    })
    app.post('/api/onboarding/complete', (c) => {
      const cur = load(ctx)
      save(ctx, { ...cur, done: true })
      if (!cur.done) for (const p of ctx.plugins.list()) void Promise.resolve().then(() => p.onOnboardingComplete?.(ctx)).catch((e) => log.error('plugin', `[plugin ${p.id}] onOnboardingComplete failed: ${errMsg(e)}`))
      return c.json({ done: true })
    })
    // Server-owned flag: set only here, never through PUT /api/settings.
    app.post('/api/onboarding/phone', (c) => {
      save(ctx, { ...load(ctx), phoneDone: true })
      return c.json({ phoneDone: true })
    })
  },
}

export default onboarding
