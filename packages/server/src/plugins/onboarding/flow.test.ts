import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createApp } from '../../http.js'
import onboarding from './index.js'
import { modelLabel, nextOf, parseCard, sensibleModel, SETUP_TEMPLATES, stepResult, suggestedTasks } from './flow.js'

test('steps advance in order and stop at the end', () => {
  assert.equal(nextOf('gmail'), 'calendar')
  assert.equal(nextOf('templates'), 'phone')
  assert.equal(nextOf('templates', true), 'tasks')
  assert.equal(nextOf('phone'), 'tasks')
  assert.equal(nextOf('tasks'), 'done')
})

test('gmail and calendar fail closed until an account is linked', () => {
  assert.deepEqual(stepResult('gmail', [], false), { ok: false, detail: 'Not connected yet.' })
  assert.equal(stepResult('calendar', [], true).ok, true)
  const off = [{ id: 'gmail:g1', title: 'Gmail is off', summary: 'Fix: turn Gmail on' }]
  assert.equal(stepResult('gmail', off, true).ok, false)
  assert.equal(stepResult('calendar', off, true).ok, true)
  assert.equal(stepResult('gmail', [{ id: 'grant:g1', title: 'x', summary: 'Grant access' }], true).detail, 'Grant access')
  assert.equal(stepResult('cursor', [{ id: 'cursor', title: 'x', summary: 'Install it' }], false).detail, 'Install it')
  assert.equal(stepResult('model', [], false).ok, true)
})

test('suggested tasks stay inside this Bot’s connected tools', () => {
  assert.deepEqual(suggestedTasks({ plugins: ['google', 'web'], connected: ['gmail'] }), [
    'Summarize unread email', 'Look this up and summarize it', 'Draft a reply I can send',
  ])
  const plain = suggestedTasks({ plugins: ['code', 'cursor', 'claude-code', 'web', 'files'], connected: [] })
  assert.equal(plain.length, 3)
  assert.ok(plain.every((t) => !/email|calendar|bug/i.test(t)))
  assert.ok(suggestedTasks({ plugins: ['cursor'], connected: ['cursor'] }).includes('Fix a bug in this repo'))
  assert.deepEqual(suggestedTasks({ plugins: [], connected: [] })[0], 'What can you help me with?')
})

test('parseCard rejects a bad step and keeps a pass/fail', () => {
  assert.throws(() => parseCard({ step: 'nope' }), /step/)
  assert.equal(parseCard({ step: 'gmail', check: 'fail', detail: 'Not connected yet.' }).check, 'fail')
})

test('model label and sensible model', () => {
  assert.equal(modelLabel('anthropic:claude-sonnet-5-5'), 'Claude Sonnet')
  const saved = {
    anthropic: process.env.ANTHROPIC_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    fireworks: process.env.FIREWORKS_API_KEY,
  }
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.OPENAI_API_KEY
  delete process.env.FIREWORKS_API_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(sensibleModel(ctx), ctx.settings.get().model)
    process.env.OPENAI_API_KEY = 'sk-test-onboarding'
    assert.equal(sensibleModel(ctx), 'openai:gpt-6.1-sol')
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      const name = k === 'anthropic' ? 'ANTHROPIC_API_KEY' : k === 'openai' ? 'OPENAI_API_KEY' : 'FIREWORKS_API_KEY'
      if (v === undefined) delete process.env[name]
      else process.env[name] = v
    }
    cleanup()
  }
})

test('POST /api/onboarding/template twice reuses the Bot', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [onboarding])
  try {
    const app = createApp(ctx, 'tok')
    const post = () => app.request('/api/onboarding/template', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'research' }) })
    const r = await post(); assert.equal(r.status, 201, await r.clone().text())
    const a = (await r.json()) as { id: string }, b = (await (await post()).json()) as { id: string }
    assert.equal(a.id, b.id)
    assert.equal(ctx.agents.list().filter((x) => x.name === 'Research').length, 1)
    // coding needs the coding skill, which this ctx lacks, so check its preset directly
    for (const t of SETUP_TEMPLATES) for (const p of ['computer', 'mac', 'code']) assert.ok(t.input.plugins?.includes(p), `${t.id} preset has ${p}`)
    for (const id of ['inbox', 'research']) {
      const r2 = await app.request('/api/onboarding/template', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ id }) })
      assert.ok(r2.status === 200 || r2.status === 201, await r2.clone().text())
      const bot = ctx.agents.get(((await r2.json()) as { id: string }).id)!
      for (const p of ['computer', 'mac', 'code']) assert.ok(bot.plugins?.includes(p), `${id} has ${p}`)
    }
  } finally { cleanup() }
})
