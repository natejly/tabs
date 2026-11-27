import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { REVIEWER_MODEL } from '@boathouse/protocol'
import { kvGet, kvSet } from './db.js'
import { askMarkdown } from './plugins/meetings/model.js'
import { ack } from './plugins/steerack/ack.js'
import { FakeClaude, makeCtx } from './testutil.js'

const rawPut = (ctx: ReturnType<typeof makeCtx>['ctx'], extra: Record<string, unknown>) => kvSet(ctx.db, 'settings', JSON.stringify({ ...JSON.parse(kvGet(ctx.db, 'settings') ?? '{}'), ...extra }))

test('default per route: provider low tier, a local Bot keeps its own model, claude-cli is Sonnet through the plan, no-key + local runtime is local:default', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const on = (model: string) => ctx.agents.update(a.id, { model })
    assert.equal(ctx.settings.lowModel(on('anthropic:claude-sonnet-5-5')), 'anthropic:claude-sonnet-5-5')
    assert.equal(ctx.settings.lowModel(on('openai:gpt-6.1-sol')), 'openai:gpt-6.1-terra')
    assert.equal(ctx.settings.lowModel(on('fireworks:accounts/fireworks/models/glm-5p3')), 'fireworks:accounts/fireworks/models/glm-5p3-flash')
    assert.equal(ctx.settings.lowModel(on('local:llama')), 'local:llama')
    assert.equal(ctx.settings.lowModel(on('claude-cli:claude-sonnet-5-5')), 'claude-cli:claude-sonnet-5-5')
    ctx.settings.lowFallback = () => 'local:default'
    assert.equal(ctx.settings.lowModel(on('anthropic:claude-sonnet-5-5')), 'local:default')
    ctx.settings.lowFallback = undefined
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' }, 'owner') // the owner's pick wins for every Bot and for no Bot
    assert.equal(ctx.settings.lowModel(on('anthropic:claude-sonnet-5-5')), 'openai:gpt-6-luna')
    assert.equal(ctx.settings.lowModel(), 'openai:gpt-6-luna')
  } finally { cleanup() }
})

test('migration: the stored reviewerModel value is kept; removed settings are ignored on read and on an old client\'s whole-object PUT', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    rawPut(ctx, { reviewerModel: 'fireworks:accounts/fireworks/models/glm-5p3-flash', quickChecks: { enabled: false, model: 'local:qwen3-1.7b' }, activity: { enabled: false, model: 'openai:gpt-6-luna' } })
    const s = ctx.settings.get() as unknown as Record<string, any>
    assert.equal(s.reviewerModel, 'fireworks:accounts/fireworks/models/glm-5p3-flash')
    assert.equal(ctx.settings.lowModel(), 'fireworks:accounts/fireworks/models/glm-5p3-flash')
    assert.equal('quickChecks' in s, false)
    assert.deepEqual(s.activity, { enabled: false }) // the switch survives, the model row is gone
    // an old desktop PUTs the whole object back, removed keys included
    const out = ctx.settings.put({ ...s, quickChecks: { enabled: true, model: 'x' }, activity: { enabled: true, model: 'y' } } as never, 'owner') as unknown as Record<string, any>
    assert.equal('quickChecks' in out, false)
    assert.deepEqual(out.activity, { enabled: true })
    assert.equal(out.reviewerModel, 'fireworks:accounts/fireworks/models/glm-5p3-flash')
    assert.equal('quickChecks' in JSON.parse(kvGet(ctx.db, 'settings')!), false)
    assert.equal(ctx.settings.get().reviewerModel === REVIEWER_MODEL, false)
  } finally { cleanup() }
})

test('removed custom providers fall back from a Bot or Background slot to the Default model', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const custom = { id: 'old-lab', name: 'Old lab', baseUrl: 'https://old-lab.example/v1', keyRef: 'custom:old-lab', models: ['chat'] }
    ctx.settings.put({ model: 'openai:gpt-6.1-sol', reviewerModel: 'old-lab:chat', customProviders: [custom] }, 'owner')
    ctx.agents.update(a.id, { model: 'old-lab:chat' })
    ctx.settings.setTurnModel(a.id, 'old-lab:chat', 'voice')
    ctx.settings.put({ customProviders: [] }, 'owner')
    assert.equal(ctx.settings.modelFor(ctx.agents.get(a.id)!), 'openai:gpt-6.1-sol')
    assert.equal(ctx.settings.lowModel(ctx.agents.get(a.id)!), 'openai:gpt-6.1-terra')
  } finally { cleanup() }
})

test('steer ack and meeting notes run on the Background model', async () => {
  const claude = new FakeClaude([], () => ({ ack: 'Got it', markdown: '# Notes' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' }, 'owner')
    ctx.agents.setStatus(a.id, 'working')
    await ack(ctx, { agentId: a.id, sessionId: a.currentSessionId, since: 0, text: 'also add tests' })
    assert.equal(claude.reviews.at(-1)!.source, 'steer_ack')
    assert.equal(claude.reviews.at(-1)!.model, 'openai:gpt-6-luna')
    await askMarkdown(ctx, a.id, 'sys', 'user')
    assert.equal(claude.reviews.at(-1)!.model, 'openai:gpt-6-luna')
  } finally { cleanup() }
})

test('no job resolves its own model: the removed settings and the FAST table are gone from the source', () => {
  const root = path.resolve(import.meta.dirname)
  const hits: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) { if (e.name !== 'eval' && e.name !== 'node_modules') walk(f); continue }
      if (!/\.ts$/.test(e.name) || /\.test\.ts$/.test(e.name) || e.name === 'settings.ts') continue // settings.ts reads the legacy keys on purpose
      const t = fs.readFileSync(f, 'utf8')
      for (const bad of [/\bFAST\[/, /\bpickModel\b/, /\bnotesModel\b/, /\bassistModel\b/, /quickChecks\b/, /activity\.model/, /quickOpenAiModel/, /(?<![A-Z_])DECISIONS_MODEL/, /llamaChoice/]) if (bad.test(t)) hits.push(`${path.relative(root, f)}: ${bad}`)
    }
  }
  walk(root)
  assert.deepEqual(hits, [])
  for (const f of ['plugins/activity/index.ts', 'plugins/steerack/ack.ts', 'plugins/memory/facts.ts', 'plugins/core/ctxindex.ts', 'plugins/optmem/optmem.ts', 'plugins/agents/botid.ts', 'plugins/crew/route.ts', 'plugins/meetings/assist.ts', 'plugins/meetings/model.ts', 'tools/task.ts', 'automode.ts', 'decisions.ts', 'approvals.ts', 'loop.ts'])
    assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /lowModel\(/, f)
})

test('a Claude plan model is accepted as the Background model and reviews run on it', async () => {
  const claude = new FakeClaude([], () => ({ ack: 'Got it' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ reviewerModel: 'claude-cli:claude-haiku-5-5' }, 'owner')
    assert.equal(ctx.settings.get().reviewerModel, 'claude-cli:claude-haiku-5-5')
    assert.equal(ctx.settings.lowModel(a), 'claude-cli:claude-haiku-5-5')
    ctx.agents.setStatus(a.id, 'working')
    await ack(ctx, { agentId: a.id, sessionId: a.currentSessionId, since: 0, text: 'also add tests' })
    assert.equal(claude.reviews.at(-1)!.model, 'claude-cli:claude-haiku-5-5')
  } finally { cleanup() }
})
