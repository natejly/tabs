import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { recover } from '../ctx.js'
import { log } from '../log.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import agentsPlugin from './agents/index.js'
import { identityIdle } from './agents/botid.js'

type TCtx = ReturnType<typeof makeCtx>['ctx']

/** A Bot saved before the cuts: written straight to the row, because a new unknown id is rejected by Agents.update. */
const seed = (ctx: TCtx, name: string, extra: string[]) => {
  const bot = ctx.agents.create({ name })
  const raw = ctx.db.prepare('SELECT data FROM agents WHERE id = ?').get(bot.id) as { data: string }
  const row = JSON.parse(raw.data) as { plugins: string[] }
  row.plugins = [...row.plugins, ...extra]
  ctx.db.prepare('UPDATE agents SET data = ? WHERE id = ?').run(JSON.stringify(row), bot.id)
  return bot.id
}

test('the owner’s two stale combinations clean up on the first boot with no error, and a second boot changes nothing', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const err = mock.method(log, 'error', () => {})
  const warn = mock.method(log, 'warn', () => {})
  try {
    const a = seed(ctx, 'A', ['botintro', 'voice', 'chromectl'])
    const b = seed(ctx, 'B', ['voice', 'opencode', 'cursor-engine', 'acp-engine'])
    await recover(ctx)
    const migrateErrors = err.mock.calls.filter((c) => c.arguments[0] === 'migrate')
    assert.deepEqual(migrateErrors.map((c) => c.arguments[1]), [])
    const pa = ctx.agents.get(a)!.plugins!, pb = ctx.agents.get(b)!.plugins!
    for (const gone of ['botintro', 'voice', 'chromectl', 'opencode', 'cursor-engine', 'acp-engine']) assert.ok(!pa.includes(gone) && !pb.includes(gone), gone)
    assert.ok(pa.includes('boathouse-browser'), 'chromectl becomes the in-app browser') // the browser plugin's own migrate ran
    assert.ok(pa.includes('memory') && pb.includes('memory'))
    assert.equal(warn.mock.calls.filter((c) => /unknown plugin/.test(String(c.arguments[1]))).length, 0)
    await recover(ctx)
    assert.deepEqual([ctx.agents.get(a)!.plugins, ctx.agents.get(b)!.plugins], [pa, pb])
    assert.deepEqual(err.mock.calls.filter((c) => c.arguments[0] === 'migrate').map((c) => c.arguments[1]), [])
  } finally { err.mock.restore(); warn.mock.restore(); cleanup() }
})

test('an unknown id that is not a removed plugin is left alone with one log line per Bot, stale ids still go, and the Bot’s own list saves', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const err = mock.method(log, 'error', () => {})
  const warn = mock.method(log, 'warn', () => {})
  try {
    const id = seed(ctx, 'C', ['botintro', 'ghost-app', 'sections', 'profile'])
    await recover(ctx)
    const once = ctx.agents.get(id)!.plugins!
    assert.ok(once.includes('ghost-app'))
    assert.ok(!once.includes('botintro') && !once.includes('sections') && !once.includes('profile'))
    assert.deepEqual(err.mock.calls.filter((c) => c.arguments[0] === 'migrate').map((c) => c.arguments[1]), [])
    const lines = warn.mock.calls.map((c) => String(c.arguments[1])).filter((m) => /unknown plugin/.test(m))
    assert.equal(lines.length, 1)
    assert.ok(lines[0].includes(id) && lines[0].includes('ghost-app') && !lines[0].includes('botintro'))
    assert.doesNotThrow(() => ctx.agents.update(id, { plugins: once })) // its own list, unknown id included
    assert.throws(() => ctx.agents.update(id, { plugins: [...once, 'brand-new-ghost'] }), /Unknown plugin "brand-new-ghost"/) // adding one is still refused
    await recover(ctx)
    assert.deepEqual(ctx.agents.get(id)!.plugins, once)
  } finally { err.mock.restore(); warn.mock.restore(); cleanup() }
})

test('role refinement waits while the model backend is not ready (boot, before the plan registers) and runs from the booted backfill', async () => {
  const claude = new FakeClaude([])
  claude.reviewer = () => ({ role: 'Inbox triage' })
  let ready = false
  ;(claude as { runsUnattended?: () => boolean }).runsUnattended = () => ready
  const { ctx, cleanup } = makeCtx(claude)
  const err = mock.method(log, 'error', () => {})
  try {
    const id = seed(ctx, 'D', [])
    await recover(ctx)
    await identityIdle(ctx)
    assert.equal(claude.reviews.length, 0) // no model call, so no "Turn on Claude plan" error at boot
    assert.deepEqual(err.mock.calls.filter((c) => c.arguments[0] === 'botid').map((c) => c.arguments[1]), [])
    ready = true
    agentsPlugin.booted!(ctx)
    await identityIdle(ctx)
    assert.ok(claude.reviews.some((r) => r.agentId === id))
  } finally { err.mock.restore(); cleanup() }
})
