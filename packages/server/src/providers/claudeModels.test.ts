import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { CLAUDE_SEED } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../testutil.js'
import { addClaudeModelSource, anthropicModelsSource, claudeModelIds, claudeModelTimes, forgetClaudeModels, idsFromCliModels } from './claudeModels.js'
import { modelAllowed, providerInfo, setCliProvider } from './keys.js'
import { capsOf } from './caps.js'
import { priceOf } from './models.js'

const times = { ...claudeModelTimes }
const offs: (() => void)[] = []
afterEach(() => { for (const f of offs.splice(0)) f(); forgetClaudeModels(); Object.assign(claudeModelTimes, times) })

/** What the real CLI's supportedModels answered on 2026-12-22 (Claude Code 2.1.357), as caps.ts maps it. */
const CLI_ROWS = [['default', 'Default (recommended)'], ['opus', 'Opus 5.6'], ['fable', 'Fable 5.2'], ['sonnet', 'Sonnet 5.6'], ['haiku', 'Haiku 5.5'], ['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-4-5-20251001', 'Haiku 4.5'], ['claude-opus-4-8', 'Opus 4.8']].map(([id, label]) => ({ id: id!, label: label! }))

test('the CLI list maps aliases to full ids and drops "default"', () => {
  assert.deepEqual(idsFromCliModels(CLI_ROWS), ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-8'])
})

test('discovery success: sources merged, deduped, ordered and cached', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    let calls = 0
    offs.push(addClaudeModelSource('cli', async () => { calls++; return idsFromCliModels(CLI_ROWS) }))
    offs.push(addClaudeModelSource('api', async () => ['claude-opus-5-6', 'claude-opus-5-7']))
    const r = await claudeModelIds(ctx)
    assert.equal(r.discovered, true)
    assert.deepEqual(r.ids, ['claude-opus-5-7', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-4-8', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001'])
    await claudeModelIds(ctx)
    assert.equal(calls, 1, 'the second ask is answered from the cache')
  } finally { cleanup() }
})

test('discovery failure, empty answers or a hang fall back to the seed', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.deepEqual((await claudeModelIds(ctx)).ids, [...CLAUDE_SEED], 'no source registered')
    offs.push(addClaudeModelSource('broken', async () => { throw new Error('CLI missing') }))
    offs.push(addClaudeModelSource('empty', async () => []))
    const r = await claudeModelIds(ctx)
    assert.deepEqual(r, { ids: [...CLAUDE_SEED], discovered: false })
    forgetClaudeModels()
    claudeModelTimes.waitMs = 30
    claudeModelTimes.sourceMs = 60
    offs.push(addClaudeModelSource('hung', () => new Promise<string[]>(() => {})))
    const t0 = Date.now()
    assert.deepEqual((await claudeModelIds(ctx)).ids, [...CLAUDE_SEED])
    assert.ok(Date.now() - t0 < 1000, 'a hung source never stalls the picker')
    assert.deepEqual((await claudeModelIds(ctx, { discover: false })).ids, [...CLAUDE_SEED])
  } finally { cleanup() }
})

test('the models endpoint is asked only with a key, and its ids are kept', async () => {
  const seen: string[] = []
  const f = (async (url: string, init?: RequestInit) => { seen.push(String(url)); assert.equal((init?.headers as Record<string, string>)['x-api-key'], 'k'); return new Response(JSON.stringify({ data: [{ id: 'claude-opus-5-6' }, { id: 'not-claude' }, { id: 42 }] })) }) as typeof fetch
  assert.deepEqual(await anthropicModelsSource(f, () => undefined)({} as never), [])
  assert.equal(seen.length, 0)
  assert.deepEqual(await anthropicModelsSource(f, () => 'k')({} as never), ['claude-opus-5-6'])
  const bad = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch
  await assert.rejects(anthropicModelsSource(bad, () => 'k')({} as never))
})

test('the Claude plan provider lists discovered models, Opus 5.6 first and latest', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setCliProvider(async () => ({ enabled: true, state: 'signed_in' }))
    offs.push(addClaudeModelSource('cli', async () => idsFromCliModels(CLI_ROWS)))
    const p = await providerInfo(ctx, 'claude-cli')
    assert.equal(p.connected, true)
    assert.equal(p.models[0]!.id, 'claude-cli:claude-opus-5-6')
    assert.equal(p.models[0]!.label, 'Claude Opus 5.6')
    assert.equal(p.models[0]!.group, 'latest')
    assert.equal(p.models.find((m) => m.id === 'claude-cli:claude-opus-5-5')!.group, 'older')
    assert.ok(p.models.every((m) => m.pays === 'plan'))
  } finally { setCliProvider(async () => ({ enabled: false, state: 'not_installed' })); cleanup() }
})

test('an unlisted well-formed Claude id is allowed while the plan offers models; other unknown ids are not', () => {
  const ids = ['claude-cli:claude-opus-5-6', 'openai:gpt-6-astra']
  assert.ok(modelAllowed(ids, 'claude-cli:claude-opus-5-6'))
  assert.ok(modelAllowed(ids, 'claude-cli:claude-opus-5-9'))
  assert.ok(!modelAllowed(ids, 'claude-cli:not a model'))
  assert.ok(!modelAllowed(ids, 'claude-cli:claude-nonesuch'), 'a bare word with no version is not a model id')
  assert.ok(!modelAllowed(ids, 'openai:gpt-9'))
  assert.ok(!modelAllowed(['openai:gpt-6-astra'], 'claude-cli:claude-opus-5-9'), 'the plan is not connected')
})

test('metadata for an unknown id falls back to family defaults instead of failing', () => {
  assert.ok(capsOf('claude-cli:claude-opus-5-9').contextWindow > 0)
  assert.ok(capsOf('claude-cli:claude-newfamily-1').contextWindow > 0)
  assert.deepEqual(priceOf('claude-cli:claude-opus-5-9'), priceOf('claude-cli:claude-opus-9'))
  assert.equal(priceOf('claude-cli:claude-opus-5-9')!.in > 0, true)
  assert.doesNotThrow(() => priceOf('claude-cli:claude-newfamily-1'))
})
