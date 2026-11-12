import { isTailnetIpv4 } from '@boathouse/protocol'
import { bindHosts } from '../../bind.js'
import { mem, OWNER } from '../optmem/optmem.js'
import type { Ctx } from '../../ctx.js'
import { rawCtx } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { connect } from '../../providers/keys.js'
import { autonomyPatch, PROVIDER_IDS, type OnboardingStatus, type ProviderId } from '@boathouse/protocol'
import { readFlag } from '../chatgpt/session.js'
import { hasPhone } from '../devices/index.js'
import { resolveKey } from '../../providers/keys.js'
import { accounts } from '../google/client.js'
import { planConfig } from '../claude-plan/status.js'
import { collectHealth, probeBins } from '../health/check.js'
import type { PluginManifest, WidgetType } from '../types.js'
import {
  STEPS, VERIFY, cardData, fallbackOf, isWizardStep, nextOf, parseCard, sensibleModel, SETUP_TEMPLATES, startBot, startBots, stepResult,
  type Card, type Progress, type Step,
} from './flow.js'

type Row = Progress & { id: string }
const store = (ctx: Ctx) => ctx.store<Row>('onboarding')

const load = (ctx: Ctx): Progress => {
  const s = store(ctx).get('state')
  const step = s?.step && (STEPS as readonly string[]).includes(s.step) ? s.step : 'gmail'
  return {
    done: s?.done === true,
    at: s?.at ?? 0,
    step,
    paused: s?.paused === true,
    skipped: (s?.skipped ?? []).filter((x): x is Step => (STEPS as readonly string[]).includes(x)),
    passed: (s?.passed ?? []).filter((x): x is Step => (VERIFY as readonly string[]).includes(x)),
    ...(s?.entryId ? { entryId: s.entryId } : {}),
    phoneDone: s?.phoneDone === true,
    wizardStep: isWizardStep(s?.wizardStep) ? s.wizardStep : 'welcome',
    wizardSkipped: (s?.wizardSkipped ?? []).filter(isWizardStep),
    wizardStarted: s?.wizardStarted === true,
  }
}

const save = (ctx: Ctx, st: Progress) => {
  store(ctx).put({
    id: 'state', done: st.done, at: st.at || Date.now(), step: st.step, paused: st.paused,
    skipped: st.skipped, passed: st.passed, phoneDone: st.phoneDone === true,
    wizardStep: st.wizardStep ?? 'welcome', wizardSkipped: st.wizardSkipped ?? [], wizardStarted: st.wizardStarted === true, ...(st.entryId ? { entryId: st.entryId } : {}),
  })
}

/** What is already set up, so the wizard skips those steps. Mirrors what each step would configure. */
const detect = (ctx: Ctx): NonNullable<OnboardingStatus['detected']> => {
  const flag = readFlag(ctx)
  return {
    models: PROVIDER_IDS.some((p) => p !== 'local' && !!resolveKey(ctx, p)) || (flag.status === 'connected' && flag.sharing) || planConfig(ctx).enabled,
    google: accounts(ctx).list().length > 0,
    phone: hasPhone(ctx),
    bot: ctx.agents.list().filter((a) => a.kind === 'bot').length > 1,
  }
}

/** Shows on a fresh install (no shared owner memory, one Bot, no conversation) or once the wizard was started and not finished. Existing installs never qualify as fresh. */
const status = (ctx: Ctx): OnboardingStatus => {
  const st = load(ctx)
  const bots = ctx.agents.list().filter((a) => a.kind === 'bot')
  const fresh = bots.length === 1 && ctx.tx.count(bots[0]!.id) === 0 && mem(ctx).list(OWNER).length === 0
  const show = !st.done && (fresh || st.wizardStarted === true)
  return {
    done: st.done, show, step: st.done ? 'done' : st.step, paused: st.paused, entryId: st.entryId ?? null, phoneDone: st.phoneDone === true,
    wizardStep: st.wizardStep ?? 'welcome', wizardSkipped: st.wizardSkipped ?? [], wizardStarted: st.wizardStarted === true,
    detected: detect(ctx),
    templates: SETUP_TEMPLATES.map(({ id, label, description }) => ({ id, label, description })),
  }
}

const phoneReady = (st: Progress) => st.phoneDone === true || bindHosts().some((h) => isTailnetIpv4(h))

/** Already bound, or the step was finished: don't show it again. */
function hopPhone(st: Progress): Progress {
  if (st.step !== 'phone' || !phoneReady(st)) return st
  const n = nextOf('phone')
  if (n === 'done') return st
  return { ...st, step: n, phoneDone: true, skipped: [...new Set([...st.skipped, 'phone' as Step])] }
}

const enablePlugin = (ctx: Ctx, agentId: string, id: string) => {
  const a = ctx.agents.get(agentId)
  if (!a) return
  const cur = a.plugins ?? ctx.plugins.defaultIds()
  if (!cur.includes(id)) ctx.agents.update(agentId, { plugins: [...cur, id] })
}

const stamp = (ctx: Ctx, st: Progress, entryId: string): Progress => ({ ...st, entryId, at: st.at || Date.now() })

/** Post the setup card, or return the one already in the chat. `resume` unpauses it. */
function ensure(ctx: Ctx, resume: boolean): { done: boolean; agentId: string; entryId: string | null; step: string; paused: boolean } {
  const main = ctx.agents.ensureMain()
  let st = load(ctx)
  if (st.done) return { done: true, agentId: main.id, entryId: st.entryId ?? null, step: 'done', paused: false }
  const prev = st.step
  st = hopPhone(st)
  enablePlugin(ctx, main.id, 'onboarding')
  const wasPaused = st.paused
  if (resume) st.paused = false
  const data = cardData(ctx, st)
  const cur = st.entryId ? ctx.tx.get(st.entryId) : undefined
  let entryId = st.entryId
  if (!cur || cur.body.kind !== 'widget' || cur.body.type !== 'onboarding.setup') {
    entryId = ctx.tx.add(main.id, main.currentSessionId, {
      kind: 'widget', pluginId: 'onboarding', type: 'onboarding.setup', state: 'active', data, fallback: fallbackOf(data),
    }).entryId
  } else if ((resume && wasPaused) || st.step !== prev) {
    ctx.tx.update(cur.entryId, { data, state: 'active', fallback: fallbackOf(data), note: undefined })
    entryId = cur.entryId
  }
  st = stamp(ctx, st, entryId!)
  save(ctx, st)
  return { done: false, agentId: main.id, entryId: entryId!, step: st.step, paused: st.paused }
}

/** The frame's accessible name is the fallback's first line, so it has to move with the step. The action return patches data again and leaves this fallback in place. */
function paint<T extends { data: Card }>(ctx: Ctx, id: string, patch: T): T {
  ctx.tx.update(id, { ...patch, fallback: fallbackOf(patch.data) })
  return patch
}

const finish = (ctx: Ctx, st: Progress, entryId: string) => {
  const data: Card = { step: st.step, title: "You're set", body: 'Setup is done.', progress: `${STEPS.indexOf(st.step) + 1} of ${STEPS.length}` }
  save(ctx, { ...st, done: true, paused: false, at: st.at || Date.now(), entryId })
  return paint(ctx, entryId, { data, state: 'done' as const, note: 'Setup complete' })
}

const advance = (ctx: Ctx, st: Progress, entryId: string) => {
  const skip = phoneReady(st)
  const n = nextOf(st.step, skip)
  if (n === 'done') return finish(ctx, st, entryId)
  const next = { ...st, step: n, paused: false, entryId, at: st.at || Date.now() }
  if (skip && nextOf(st.step) === 'phone') next.skipped = [...new Set([...next.skipped, 'phone' as Step])]
  save(ctx, next)
  return paint(ctx, entryId, { data: cardData(ctx, next), note: undefined as string | undefined })
}

const guard = (st: Progress) => { if (st.paused) throw new Error('Resume setup first'); if (st.done) throw new Error('Setup is already done') }

const widgets: Record<string, WidgetType> = {
  'onboarding.setup': {
    parse: parseCard,
    actions: {
      check: {
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
          if (!(VERIFY as readonly string[]).includes(st.step)) throw new Error('Nothing to check on this step')
          const r = stepResult(st.step, collectHealth(ctx, probeBins()), accounts(ctx).list().length > 0)
          st.passed = r.ok ? [...new Set([...st.passed, st.step])] : st.passed.filter((x) => x !== st.step)
          if (r.ok && (st.step === 'gmail' || st.step === 'calendar')) enablePlugin(ctx, w.agentId, 'google')
          save(ctx, stamp(ctx, st, w.entryId))
          const data: Card = { ...cardData(ctx, st), check: r.ok ? 'pass' : 'fail', detail: r.detail }
          return paint(ctx, w.entryId, { data })
        },
      },
      continue: {
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
          const card = w.body.data as Card
          if ((VERIFY as readonly string[]).includes(st.step) && card.check !== 'pass') throw new Error('Check has to pass before continuing. Skip this step to move on.')
          if (st.step === 'phone') st.phoneDone = true
          return advance(ctx, st, w.entryId)
        },
      },
      skip: {
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
          if (st.step === 'phone') st.phoneDone = true
          st.skipped = [...new Set([...st.skipped, st.step])]
          return advance(ctx, st, w.entryId)
        },
      },
      pause: {
        async run(ctx, w) {
          const st = load(ctx)
          if (st.done) throw new Error('Setup is already done')
          st.paused = true
          save(ctx, stamp(ctx, st, w.entryId))
          return paint(ctx, w.entryId, { data: cardData(ctx, { ...st, paused: true }) })
        },
      },
      resume: {
        async run(ctx, w) {
          const st = load(ctx)
          if (st.done) throw new Error('Setup is already done')
          st.paused = false
          save(ctx, stamp(ctx, st, w.entryId))
          return paint(ctx, w.entryId, { data: cardData(ctx, st) })
        },
      },
      saveKey: {
        input: { provider: { type: 'string', enum: ['anthropic', 'openai', 'fireworks'] }, key: { type: 'string', max: 500 } },
        async run(ctx, w, input) {
          const st = load(ctx)
          guard(st)
          if (st.step !== 'model') throw new Error('Not on the API key step')
          const key = typeof input.key === 'string' ? input.key.trim() : ''
          if (key.length < 8) throw new Error('Key is too short')
          await connect(ctx, input.provider as ProviderId, key)
          const r = stepResult('model', collectHealth(ctx, probeBins()), false)
          st.passed = r.ok ? [...new Set([...st.passed, 'model' as Step])] : st.passed.filter((x) => x !== 'model')
          save(ctx, stamp(ctx, st, w.entryId))
          return paint(ctx, w.entryId, { data: { ...cardData(ctx, st), check: r.ok ? 'pass' as const : 'fail' as const, detail: r.detail } })
        },
      },
      confirm: {
        ownerOnly: true,
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
          if (st.step !== 'defaults') throw new Error('Not on the defaults step')
          const cur = ctx.settings.get()
          rawCtx(ctx).settings.put({ model: sensibleModel(ctx), ...autonomyPatch('high'), budget: { ...cur.budget, ntfy: true } }) // kernel write; confirm is ownerOnly (widget hook), a device cannot trigger it
          return advance(ctx, st, w.entryId)
        },
      },
      pick: {
        input: { id: { type: 'string', enum: ['coding', 'inbox', 'research', 'voice', 'calendar', 'writing'], max: 40 } },
        async run(ctx, w, input) {
          const st = load(ctx)
          guard(st)
          if (st.step !== 'templates') throw new Error('Not on the templates step')
          const t = SETUP_TEMPLATES.find((x) => x.id === input.id)
          if (!t) throw new Error('Unknown template')
          const skills = (t.input.skills ?? []).filter((n) => ctx.skills.has(n))
          ctx.agents.create({ ...t.input, ...(skills.length ? { skills } : {}) })
          return advance(ctx, st, w.entryId)
        },
      },
      finish: {
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
          return finish(ctx, st, w.entryId)
        },
      },
    },
  },
}

const onboarding: PluginManifest = {
  id: 'onboarding',
  name: 'Onboarding',
  icon: 'sparkles',
  version: '1.0.0',
  description: 'First-run setup in the chat',
  capabilities: ['host_shell', 'gate'], // collectHealth reads ctx.bridge; no host_* tool surface, so the gate is unchanged
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  hidden: true,
  defaultEnabled: false,
  collections: ['onboarding'],
  widgets,
  routes: (app, ctx) => {
    app.get('/api/onboarding', (c) => c.json(status(ctx)))
    app.post('/api/onboarding/start', async (c) => {
      const b = await c.req.json().catch(() => ({})) as { resume?: unknown }
      return c.json(ensure(ctx, b?.resume === true))
    })
    // Server-owned flag: set only here (first `at` wins), never through PUT /api/settings.
    app.post('/api/onboarding/phone', (c) => {
      const cur = load(ctx)
      save(ctx, { ...cur, phoneDone: true })
      return c.json({ phoneDone: true })
    })
    // Wizard position survives a closed window or a relaunch. Starting it (first write) makes it keep showing.
    app.post('/api/onboarding/progress', async (c) => {
      const b = await c.req.json().catch(() => ({})) as { step?: unknown; skipped?: unknown }
      const cur = load(ctx)
      if (cur.done) return c.json(status(ctx))
      if (b.step !== undefined && !isWizardStep(b.step)) throw new HttpError(400, 'unknown step')
      const skipped = Array.isArray(b.skipped) ? [...new Set(b.skipped.filter(isWizardStep))] : cur.wizardSkipped
      save(ctx, { ...cur, wizardStep: b.step ?? cur.wizardStep, wizardSkipped: skipped, wizardStarted: true })
      return c.json(status(ctx))
    })
    // Run it again from Settings. phoneDone stays: pairing is not repeated.
    app.post('/api/onboarding/reset', (c) => {
      save(ctx, { ...load(ctx), done: false, wizardStep: 'welcome', wizardSkipped: [], wizardStarted: true })
      return c.json(status(ctx))
    })
    // A starter Bot from the preset list that the status payload ships.
    app.post('/api/onboarding/template', async (c) => {
      const b = await c.req.json().catch(() => ({})) as { id?: unknown }
      if (typeof b.id !== 'string' || !SETUP_TEMPLATES.some((x) => x.id === b.id)) throw new HttpError(400, 'unknown template')
      const { agent, created } = startBot(ctx, b.id)
      return c.json(agent, created ? 201 : 200)
    })
    // Several starters at once ("Start with 3 Bots"); one failing does not undo the others.
    app.post('/api/onboarding/templates', async (c) => {
      const b = await c.req.json().catch(() => ({})) as { ids?: unknown }
      if (!Array.isArray(b.ids) || b.ids.length === 0 || b.ids.length > SETUP_TEMPLATES.length * 2 || b.ids.some((x) => typeof x !== 'string')) throw new HttpError(400, 'ids must be a short list of template ids')
      return c.json({ results: startBots(ctx, b.ids as string[]) })
    })
    app.post('/api/onboarding/complete', (c) => {
      const cur = load(ctx)
      const at = cur.at || Date.now()
      if (cur.entryId) {
        const e = ctx.tx.get(cur.entryId)
        if (e?.body.kind === 'widget' && e.body.state === 'active') ctx.tx.update(cur.entryId, { state: 'done', note: 'Skipped' })
      }
      save(ctx, { ...cur, done: true, paused: false, at, ...(cur.entryId ? { entryId: cur.entryId } : {}) })
      return c.json({ done: true, at })
    })
  },
}

export default onboarding
