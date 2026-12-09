import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ConfigError, type BetaMessage, type ClaudeClient } from '../claude.js'
import { createRouter } from './router.js'

const stream = { start() {}, delta() {} }
const base = { system: [], messages: [], tools: [], effort: 'low' as const }

test('prewarm does nothing off Anthropic (no network)', async () => {
  const r = createRouter(() => 'k', (async () => { throw new Error('network!') }) as unknown as typeof fetch)
  assert.deepEqual((await r.prewarm!({ ...base, model: 'openai:gpt-5' })).content, [])
})


const stub = (name: string, calls: string[], attended = true): ClaudeClient => ({
  async stream(req) { calls.push(`${name}:stream:${req.model}`); return { content: [] } as unknown as BetaMessage },
  async review(req) { calls.push(`${name}:review:${req.model}`); return {} },
  runsUnattended: () => attended,
  limitedUntil: () => 99,
})

test('a cursor: or grok: model goes to its own client, never the Claude plan client', async () => {
  const calls: string[] = []
  const r = createRouter(() => undefined, undefined, undefined, undefined, () => stub('claude', calls), (p) => stub(p, calls))
  await r.stream({ ...base, model: 'cursor:grok-4.7-high' }, stream)
  await r.stream({ ...base, model: 'grok:grok-4.7' }, stream)
  await r.review({ model: 'cursor:auto', system: '', user: '', schema: {} })
  await r.stream({ ...base, model: 'claude-cli:claude-opus-5-5' }, stream)
  await r.stream({ ...base, model: 'cursors:what' }, stream) // an unknown prefix is the plan, as before
  assert.deepEqual(calls, ['cursor:stream:cursor:grok-4.7-high', 'grok:stream:grok:grok-4.7', 'cursor:review:cursor:auto', 'claude:stream:claude-cli:claude-opus-5-5', 'claude:stream:cursors:what'])
})

test('with no Cursor or Grok client the turn says that CLI is not signed in, not "turn on Claude plan"', async () => {
  const calls: string[] = []
  const r = createRouter(() => undefined, undefined, undefined, undefined, () => stub('claude', calls), () => undefined)
  for (const [model, words] of [['cursor:auto', /^Cursor is not signed in\. Run cursor-agent login/], ['grok:grok-4.7', /^Grok is not signed in\. Run grok login/]] as const) {
    const e = await r.stream({ ...base, model }, stream).then(() => undefined, (x: Error) => x)
    assert.ok(e instanceof ConfigError)
    assert.match(e.message, words)
    assert.ok(!/claude plan/i.test(e.message) && !/error/i.test(e.message) && e.message.length <= 160)
    await assert.rejects(r.review({ model, system: '', user: '', schema: {} }), ConfigError)
  }
  assert.deepEqual(calls, [])
})

test('cursor and grok run unattended for no source but the owner\'s own (user, task, triage); no client = cannot run; limitedUntil is 0', () => {
  const calls: string[] = []
  const r = createRouter(() => undefined, undefined, undefined, undefined, () => stub('claude', calls), (p) => stub(p, calls))
  for (const model of ['cursor:auto', 'grok:grok-4.7']) {
    for (const source of ['user', 'task', 'triage']) assert.equal(r.runsUnattended!(model, source), true, `${model} ${source}`)
    for (const source of ['routine', 'heartbeat', 'agent', 'wake', 'reviewer', 'activity']) assert.equal(r.runsUnattended!(model, source), false, `${model} ${source}`)
    assert.equal(r.limitedUntil!(model, 'routine'), 0)
  }
  const none = createRouter(() => undefined, undefined, undefined, undefined, () => stub('claude', calls), () => undefined)
  assert.equal(none.runsUnattended!('cursor:auto', 'user'), false)
  assert.equal(none.runsUnattended!('openai:gpt-5', 'routine'), true)
})
