import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { setModelConfig } from './providers/registry.js'
import { Usage, estimateUsd } from './usage.js'

const t = (input: number, output = 0) => ({ input, output, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
const make = () => {
  const u = new Usage(new Database(':memory:') as never, () => DEFAULT_SETTINGS)
  u.now = () => Date.parse('2026-10-26T12:00:00Z')
  return u
}

test('each call is a ledger row with payer, reason, chat and Bot', () => {
  const u = make()
  u.record({ agentId: 'a', sessionId: 's1', source: 'user', model: 'openai:gpt-5', tokens: t(1000, 10), billing: 'subscription' })
  u.record({ agentId: 'a', sessionId: 's1', source: 'user', model: 'openai:gpt-5', tokens: t(2000, 20), billing: 'api_key', reason: 'image' })
  u.record({ agentId: 'b', sessionId: 's2', source: 'routine', model: 'openai:gpt-6.1-sol', tokens: t(1_000_000), billing: 'api_key' })
  u.record({ agentId: 'b', source: 'claude-code', model: 'claude-sonnet-5-5', tokens: t(5) })
  const b = u.report(7).breakdown!
  const get = (g: keyof typeof b, key: string) => b[g].find((r) => r.key === key)!
  assert.equal(get('payer', 'chatgpt_plan').usd, 0)
  assert.equal(get('payer', 'openai_key:image').reason, 'image')
  assert.equal(get('payer', 'openai_key:image').inputTokens, 2000)
  assert.equal(get('payer', 'openai_key').calls, 1)
  assert.equal(get('payer', 'claude_code').calls, 1)
  assert.equal(get('chat', 's1').calls, 2)
  assert.equal(get('chat', 's1').inputTokens, 3000)
  assert.equal(get('bot', 'a').outputTokens, 30)
  assert.equal(get('bot', 'b').calls, 2)
  assert.equal(get('model', 'openai:gpt-5').calls, 2)
  assert.equal(get('feature', 'chat').calls, 2)
  assert.equal(get('feature', 'routines').calls, 1)
  assert.equal(get('day', '2026-10-26').calls, 4)
  assert.ok(Math.abs(get('day', '2026-10-26').usd - (get('payer', 'openai_key:image').usd + get('payer', 'openai_key').usd + get('payer', 'claude_code').usd)) < 1e-9)
})

test('the aggregate table and budget totals are unchanged by the ledger', () => {
  const u = make()
  u.record({ agentId: 'a', model: 'openai:gpt-6.1-sol', tokens: t(1_000_000) })
  assert.equal(u.spentToday().total, u.report().rows[0].usd)
  assert.equal(u.report().breakdown!.payer[0].reason, undefined)
})

test('breakdown respects the range', () => {
  const u = make()
  u.record({ model: 'openai:gpt-5', tokens: t(1) })
  u.now = () => Date.parse('2026-11-20T12:00:00Z')
  assert.equal(u.report(7).breakdown!.day.length, 0)
  assert.equal(u.report(30).breakdown!.day.length, 1)
})

test('A10: an unpriced model counts at a fallback price while a hard-stop cap is set', () => {
  const settings = { ...DEFAULT_SETTINGS, budget: { ...DEFAULT_SETTINGS.budget, hardStop: true, dailyUsdTotal: 0.01 } }
  const u = new Usage(new Database(':memory:') as never, () => settings)
  u.now = () => Date.parse('2026-10-26T12:00:00Z')
  u.record({ agentId: 'x', source: 'routine', model: 'openai:some-new-model-2027', tokens: t(50_000_000, 5_000_000) })
  assert.ok(u.spentToday().total > 0.01)
  assert.equal(u.check('x', { source: 'routine', model: 'openai:some-new-model-2027' })?.scope, 'total')
  u.record({ agentId: 'y', source: 'routine', model: 'local:llama', tokens: t(50_000_000) }) // local stays free
  assert.equal(u.spentToday().perBot.y, 0)
})

test('MA-3 11: a local model with an owner price costs money and stays billed as local; unpriced stays free; history is untouched', () => {
  const u = make()
  u.record({ agentId: 'a', source: 'user', model: 'local:qwen3-8b', tokens: t(1_000_000, 0) })
  assert.equal(u.spentToday().perBot.a, 0) // no price: free
  setModelConfig(undefined, { 'local:qwen3-8b': { priceIn: 2, priceOut: 4 } })
  try {
    const cost = u.record({ agentId: 'a', source: 'user', model: 'local:qwen3-8b', tokens: t(1_000_000, 0) })
    assert.equal(cost, 2)
    const rows = (u as any).db.prepare('SELECT billing, usd FROM usage_calls ORDER BY at, rowid').all()
    assert.deepEqual(rows.map((r: any) => r.billing), ['local', 'local'])
    assert.deepEqual(rows.map((r: any) => r.usd), [0, 2]) // the earlier row keeps its $0
  } finally { setModelConfig(undefined, undefined) }
})

test('#609: a row recorded at $0 before its model had a price stays unpriced; a new row is priced', () => {
  const u = make()
  const model = 'openai:gpt-6.1-sol'
  u.record({ agentId: 'a', source: 'user', model, tokens: t(1000, 100) })
  const db = (u as any).db
  db.prepare('UPDATE usage SET usd=0').run() // what the old table-less build stored
  db.prepare('UPDATE usage_calls SET usd=0').run()
  const old = u.report(7)
  assert.equal(old.rows[0].priced, false)
  assert.equal(old.breakdown!.model[0].priced, false)
  u.now = () => Date.parse('2026-10-27T12:00:00Z')
  u.record({ agentId: 'a', source: 'user', model, tokens: t(1000, 100) })
  const r = u.report(7)
  assert.equal(r.rows.find((x) => x.day === '2026-10-27')!.priced, true)
  assert.equal(r.breakdown!.day.find((x) => x.key === '2026-10-27')!.priced, true)
})

test('an OpenAI cache write is billed at 1.25x input, a read at the model cr', () => {
  const z = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
  assert.equal(estimateUsd('openai:gpt-6.1-terra', { ...z, cacheWrite: 1e6 }), 1.25)
  assert.equal(estimateUsd('openai:gpt-6.1-terra', { ...z, cacheRead: 1e6 }), 0.05)
})

test('isPaused: a daily-cap pause lifts when the cap is raised or Stop at the limit is turned off; still over the cap stays paused', () => {
  const cfg = { ...DEFAULT_SETTINGS, budget: { ...DEFAULT_SETTINGS.budget, hardStop: true, dailyUsdTotal: 0, dailyUsdPerBot: 0.01 } }
  const db = new Database(':memory:')
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)') // the pause flags live in the key-value table
  const u = new Usage(db as never, () => cfg)
  u.now = () => Date.parse('2026-10-26T12:00:00Z')
  u.record({ agentId: 'x', source: 'routine', model: 'openai:some-new-model-2027', tokens: t(50_000_000, 5_000_000) })
  assert.equal(u.check('x', { source: 'routine' })?.scope, 'bot')
  u.pause('x', { daily: true })
  assert.equal(u.isPaused('x'), true) // still over its cap
  cfg.budget = { ...cfg.budget, dailyUsdPerBot: 1_000_000 } // raised
  assert.equal(u.isPaused('x'), false)
  cfg.budget = { ...cfg.budget, dailyUsdPerBot: 0.01 }
  assert.equal(u.isPaused('x'), false, 'cleared for good, not re-paused by a read')
  u.pause('x', { daily: true })
  assert.equal(u.isPaused('x'), true)
  cfg.budget = { ...cfg.budget, hardStop: false }
  assert.equal(u.isPaused('x'), false)
  u.pause('x') // a Bot computer's own limit is not a daily-cap pause: it stays until tomorrow
  assert.equal(u.isPaused('x'), true)
})

test('isPaused: a daily pause and a plain pause on one key never drop each other, in either order, per Bot and global', () => {
  const cfg = { ...DEFAULT_SETTINGS, budget: { ...DEFAULT_SETTINGS.budget, hardStop: true, dailyUsdTotal: 0.01, dailyUsdPerBot: 0.01 } }
  const db = new Database(':memory:')
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)')
  const u = new Usage(db as never, () => cfg)
  let now = Date.parse('2026-10-26T12:00:00Z')
  u.now = () => now
  u.record({ agentId: 'x', source: 'routine', model: 'openai:some-new-model-2027', tokens: t(50_000_000, 5_000_000) })
  const lift = () => { cfg.budget = { ...cfg.budget, dailyUsdPerBot: 1_000_000, dailyUsdTotal: 1_000_000 } }
  const raise = () => { cfg.budget = { ...cfg.budget, dailyUsdPerBot: 0.01, dailyUsdTotal: 0.01 } }
  for (const key of ['x', '']) {
    for (const order of ['plain-daily', 'daily-plain']) {
      raise(); u.clearPauses(); now = Date.parse('2026-10-26T12:00:00Z')
      if (order === 'plain-daily') { u.pause(key); u.pause(key, { daily: true }) } else { u.pause(key, { daily: true }); u.pause(key) }
      assert.equal(u.isPaused('x'), true)
      lift()
      assert.equal(u.isPaused('x'), true, `${order} ${key || 'global'}: lifting the daily cap keeps the plain pause`)
      raise()
      assert.equal(u.isPaused('x'), true, 'the plain pause is not re-armed as a daily one: still paused')
      now = Date.parse('2026-10-27T12:00:00Z')
      assert.equal(u.isPaused('x'), false, 'next day both are clear')
    }
  }
  raise(); u.clearPauses(); now = Date.parse('2026-10-26T12:00:00Z')
  u.pause('x', { daily: true })
  lift()
  assert.equal(u.isPaused('x'), false, 'a daily pause alone lifts at once')
})

test('OpenAI-table pricing: openai:gpt-5.4 is priced from the OpenAI table; the bare id would be Opus', () => {
  const u = make()
  u.record({ agentId: 'a', source: 'codex', model: 'openai:gpt-5.4', tokens: t(1_000_000), billing: 'api_key' })
  const bare = make()
  bare.record({ agentId: 'a', source: 'codex', model: 'gpt-5.4', tokens: t(1_000_000), billing: 'api_key' })
  assert.ok(u.spentToday().total > 0)
  assert.notEqual(u.spentToday().total, bare.spentToday().total)
})

test('13: the first record of a day prunes per-call history past retention, and only once a day', () => {
  const u = make()
  u.record({ agentId: 'a', model: 'openai:gpt-5', tokens: t(10) })
  const db = (u as any).db
  db.prepare('UPDATE usage_calls SET at=?').run(Date.parse('2026-10-26T12:00:00Z') - 100 * 86_400_000)
  u.record({ agentId: 'a', model: 'openai:gpt-5', tokens: t(10) }) // same day: no second prune
  assert.equal((db.prepare('SELECT COUNT(*) n FROM usage_calls').get() as { n: number }).n, 2)
  u.now = () => Date.parse('2026-10-27T12:00:00Z')
  u.record({ agentId: 'a', model: 'openai:gpt-5', tokens: t(10) }) // next day: the old row goes (the two recent ones stay)
  assert.equal((db.prepare('SELECT COUNT(*) n FROM usage_calls').get() as { n: number }).n, 2)
  assert.equal((db.prepare('SELECT COUNT(*) n FROM usage_calls WHERE at<?').get(Date.parse('2026-10-26T12:00:00Z') - 90 * 86_400_000) as { n: number }).n, 0)
})

test('spentBySource: one source, one day, dollars and call count; $0 calls still count', () => {
  const u = make()
  u.record({ source: 'alpha', model: 'openai:gpt-5', tokens: t(1_000_000), billing: 'api_key' })
  u.record({ source: 'alpha', model: 'local:tiny', tokens: t(10), billing: 'local' }) // $0 but one row
  u.record({ source: 'beta', model: 'openai:gpt-5', tokens: t(1_000_000), billing: 'api_key' })
  const a = u.spentBySource('alpha')
  assert.equal(a.calls, 2)
  assert.ok(a.usd > 0)
  assert.equal(u.spentBySource('beta').calls, 1)
  assert.deepEqual(u.spentBySource('nobody'), { usd: 0, calls: 0 })
  u.now = () => Date.parse('2026-10-27T12:00:00Z') // a new day starts empty
  assert.deepEqual(u.spentBySource('alpha'), { usd: 0, calls: 0 })
  assert.equal(u.spentBySource('alpha', '2026-10-26').calls, 2)
})

test('spentBySource: "today" follows the owner time zone', () => {
  const u = new Usage(new Database(':memory:') as never, () => ({ ...DEFAULT_SETTINGS, timezone: 'Pacific/Auckland' }))
  u.now = () => Date.parse('2026-10-26T12:00:00Z') // 01:00 on the 27th in Auckland
  u.record({ source: 'alpha', model: 'local:tiny', tokens: t(1), billing: 'local' })
  assert.equal(u.spentBySource('alpha', '2026-10-27').calls, 1)
  assert.equal(u.spentBySource('alpha', '2026-10-26').calls, 0)
  assert.equal(u.spentBySource('alpha').calls, 1)
})
