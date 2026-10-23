import { mem, OWNER } from '../optmem/optmem.js'
import type { Ctx } from '../../ctx.js'
import { connect } from '../../providers/keys.js'
import type { ProviderId } from '@boathouse/protocol'
import { accounts } from '../google/client.js'
import { collectHealth, probeBins } from '../health/check.js'
import type { PluginManifest, WidgetType } from '../types.js'
import {
  STEPS, VERIFY, autonomyPatch, cardData, fallbackOf, nextOf, parseCard, sensibleModel, SETUP_TEMPLATES, stepResult,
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
  }
}

const save = (ctx: Ctx, st: Progress) => {
  store(ctx).put({
    id: 'state', done: st.done, at: st.at || Date.now(), step: st.step, paused: st.paused,
    skipped: st.skipped, passed: st.passed, ...(st.entryId ? { entryId: st.entryId } : {}),
  })
}

/** First-run: a brand-new install (no shared owner memory, one Bot, no conversation) that has not finished. */
const status = (ctx: Ctx) => {
  const st = load(ctx)
  const bots = ctx.agents.list().filter((a) => a.kind === 'bot')
  const show = !st.done && bots.length === 1 && ctx.tx.count(bots[0]!.id) === 0 && mem(ctx).list(OWNER).length === 0
  return { done: st.done, show, step: st.done ? 'done' : st.step, paused: st.paused, entryId: st.entryId ?? null }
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
  } else if (resume && wasPaused) {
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
  const n = nextOf(st.step)
  if (n === 'done') return finish(ctx, st, entryId)
  const next = { ...st, step: n, paused: false, entryId, at: st.at || Date.now() }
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
          return advance(ctx, st, w.entryId)
        },
      },
      skip: {
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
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
        async run(ctx, w) {
          const st = load(ctx)
          guard(st)
          if (st.step !== 'defaults') throw new Error('Not on the defaults step')
          const cur = ctx.settings.get()
          ctx.settings.put({ model: sensibleModel(ctx), approvalModes: autonomyPatch(), budget: { ...cur.budget, ntfy: true } })
          return advance(ctx, st, w.entryId)
        },
      },
      pick: {
        input: { id: { type: 'string', enum: ['coding', 'inbox', 'research'], max: 40 } },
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
