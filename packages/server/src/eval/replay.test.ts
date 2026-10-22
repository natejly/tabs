import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text } from '../testutil.js'
import { fakeClientFor, formatResults, loadCases, recordCase, redactPii, runCase, type ReplayCase } from './replay.js'

test('replay (fake): every seed case passes', async () => {
  const cases = loadCases()
  assert.ok(cases.length >= 2)
  const rs = []
  for (const c of cases) rs.push(await runCase(c, { client: fakeClientFor(c), real: false }))
  console.log('\n' + formatResults(rs))
  for (const r of rs) assert.ok(r.ok, `${r.id}: ${JSON.stringify(r.steps)}`)
})

test('redactPii: scrubs emails, phones, ips, card numbers, names; leaves dates and short numbers', () => {
  assert.equal(redactPii('mail bob@example.com now'), 'mail [email] now')
  for (const p of ['+1 555-123-4567', '(555) 123-4567', '555.123.4567']) assert.equal(redactPii(`call ${p} ok`), 'call [phone] ok')
  assert.equal(redactPii('host 192.168.1.20 up'), 'host [ip] up')
  assert.equal(redactPii('card 4111 1111 1111 1111 x'), 'card [number] x')
  assert.equal(redactPii('Nate and nate, not Senate', ['Nate']), '[name] and [name], not Senate')
  const keep = 'On 2026-10-21 I had 42 items, v1.2.3, see https://example.com/a/b?c=1'
  assert.equal(redactPii(keep), keep)
})

test('assertions: contains/notContains/matches/sameSession/historyMin/toolCalled/noTools report failures', async () => {
  const c: ReplayCase = { id: 'x', title: 'x', recordedAt: '2026-10-21', steps: [{ user: 'hi', recorded: 'hello there', assert: [
    { contains: 'HELLO' }, { notContains: 'bye' }, { matches: 'h.llo' }, { sameSession: true }, { historyMin: 2 }, { noTools: true },
    { contains: 'zebra' }, { notContains: 'there' }, { matches: '^nope$' }, { historyMin: 99 }, { toolCalled: 'bash' },
  ] }] }
  const r = await runCase(c, { client: fakeClientFor(c), real: false })
  assert.equal(r.ok, false)
  assert.deepEqual(r.steps[0]!.failures, ['reply lacks "zebra"', 'reply has "there"', 'reply does not match /^nope$/', 'history 2 < 99', 'tool bash not called'])
  const ok = await runCase({ ...c, steps: [{ ...c.steps[0]!, assert: [{ noTools: true }] }] }, { client: fakeClientFor(c), real: false })
  assert.equal(ok.ok, true)
})

test('recordCase: reads a Bot session from a data root and redacts it', async () => {
  const key = 'sk-' + 'a'.repeat(30)
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([[text(`Email me at bob@example.com, key ${key}`)]]))
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hi I am Nate, call 555-123-4567' })
    await ctx.loop.idle(main.id)
    const c = recordCase({ dataRoot: root, agent: main.id, id: 't', names: ['Nate'] })
    const s = c.steps[0]!
    assert.equal(c.steps.length, 1)
    assert.ok(s.user.includes('[name]') && s.user.includes('[phone]'))
    assert.ok(s.recorded!.includes('[email]') && s.recorded!.includes('[secret hidden]'))
    assert.ok(!/Nate|555|bob@|sk-a/.test(JSON.stringify(c)))
    assert.equal(s.grade, 'The reply does what the recorded reply did.')
  } finally { cleanup() }
})

test('recordCase: a missing server.db throws and is not created', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-empty-'))
  try {
    assert.throws(() => recordCase({ dataRoot: dir, agent: 'x', id: 't' }), /no server\.db/)
    assert.deepEqual(fs.readdirSync(dir), [])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('runCase real: a missing grader key skips instead of failing', async () => {
  const c: ReplayCase = { id: 'g', title: 'g', recordedAt: '2026-10-21', steps: [{ user: 'hi', grade: 'be nice' }] }
  const fake = new FakeClaude([[text('ok')]])
  const r = await runCase(c, { client: fake, real: true, model: 'anthropic:claude-haiku-5-5', grader: 'openai:gpt-5-mini', hasKey: (p) => p !== 'openai' })
  assert.equal(r.skipped, 'no key for openai')
  assert.equal(fake.calls.length, 0)
})
