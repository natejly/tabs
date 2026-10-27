import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { Usage } from './usage.js'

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
  u.record({ agentId: 'b', sessionId: 's2', source: 'routine', model: 'anthropic:claude-sonnet-5-5', tokens: t(1_000_000) })
  u.record({ agentId: 'b', source: 'claude-code', model: 'claude-sonnet-5-5', tokens: t(5) })
  const b = u.report(7).breakdown!
  const get = (g: keyof typeof b, key: string) => b[g].find((r) => r.key === key)!
  assert.equal(get('payer', 'chatgpt_plan').usd, 0)
  assert.equal(get('payer', 'openai_key:image').reason, 'image')
  assert.equal(get('payer', 'openai_key:image').inputTokens, 2000)
  assert.equal(get('payer', 'anthropic_key').calls, 1)
  assert.equal(get('payer', 'claude_code').calls, 1)
  assert.equal(get('chat', 's1').calls, 2)
  assert.equal(get('chat', 's1').inputTokens, 3000)
  assert.equal(get('bot', 'a').outputTokens, 30)
  assert.equal(get('bot', 'b').calls, 2)
  assert.equal(get('model', 'openai:gpt-5').calls, 2)
  assert.equal(get('feature', 'chat').calls, 2)
  assert.equal(get('feature', 'routines').calls, 1)
  assert.equal(get('day', '2026-10-26').calls, 4)
  assert.ok(Math.abs(get('day', '2026-10-26').usd - (get('payer', 'openai_key:image').usd + get('payer', 'anthropic_key').usd + get('payer', 'claude_code').usd)) < 1e-9)
})

test('the aggregate table and budget totals are unchanged by the ledger', () => {
  const u = make()
  u.record({ agentId: 'a', model: 'anthropic:claude-sonnet-5-5', tokens: t(1_000_000) })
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
