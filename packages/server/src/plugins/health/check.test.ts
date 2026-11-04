import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, addMac, makeCtx } from '../../testutil.js'
import { accounts, FULL_PERMS, scopesFor } from '../google/client.js'
import { collectHealth, publishHealth } from './check.js'

const bins = { cursor: true, claude: true }

test('health stays out of the inbox until something is broken, then leaves when it is fixed', () => {
  const saved = process.env.ANTHROPIC_API_KEY
  const savedClaude = process.env.CLAUDE_KEY
  process.env.ANTHROPIC_API_KEY = 'sk-test-health-1234'
  delete process.env.CLAUDE_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    addMac(ctx)
    const m0 = ctx.agents.ensureMain()
    const main = ctx.agents.update(m0.id, { plugins: (m0.plugins ?? []).filter((p) => p !== 'google') }) // google is on by default; start without it
    publishHealth(ctx, collectHealth(ctx, bins))
    assert.equal(ctx.inbox.list().length, 0)

    const broken = collectHealth(ctx, { cursor: false, claude: true })
    assert.ok(broken.some((f) => /Cursor CLI/.test(f.title) && /Fix:/.test(f.summary)))
    publishHealth(ctx, broken)
    const item = ctx.inbox.list()[0]!
    assert.equal(item.id, 'health:daily')
    assert.match(item.title, /Cursor CLI/)
    assert.match(item.summary, /Fix:/)
    assert.equal(item.agentId, main.id)

    publishHealth(ctx, collectHealth(ctx, bins))
    assert.equal(ctx.inbox.list().length, 0)

    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'google'] })
    const noAcct = collectHealth(ctx, bins)
    assert.ok(noAcct.some((f) => f.id === 'gmail') && noAcct.some((f) => f.id === 'calendar'))

    accounts(ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, invalid: true, perms: FULL_PERMS, granted: scopesFor(FULL_PERMS) })
    assert.ok(collectHealth(ctx, bins).some((f) => /expired/.test(f.title)))

    accounts(ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, perms: FULL_PERMS, granted: [] })
    assert.ok(collectHealth(ctx, bins).some((f) => /about to break/.test(f.title)))

    const m = ctx.bridge.listMachines()[0]!
    ctx.bridge.hello(m.machineId, { label: m.label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' })
    const row = ctx.bridge.machines.get(m.machineId)!
    ctx.bridge.machines.put({ ...row, lastSeen: 1 })
    assert.ok(collectHealth(ctx, bins).some((f) => /about to drop/.test(f.title)))
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = saved
    if (savedClaude === undefined) delete process.env.CLAUDE_KEY
    else process.env.CLAUDE_KEY = savedClaude
    cleanup()
  }
})

test('health reminds about routines left paused by Stop all, read-only, and not while halted', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const mk = (name: string) => ctx.scheduler.create(main.id, { name, prompt: 'p', cron: '0 9 * * 1' })
    const ids = (f: ReturnType<typeof collectHealth>) => f.filter((x) => x.id === 'halt-paused-routines')
    const a = mk('Weekly report')
    const b = mk('Owner paused')
    ctx.scheduler.update(a.id, { paused: true, pausedBy: 'halt' })
    ctx.scheduler.update(b.id, { paused: true })

    const one = ids(collectHealth(ctx, bins))
    assert.equal(one.length, 1)
    assert.equal(one[0]!.title, '1 routine is still paused by Stop all')
    assert.match(one[0]!.summary, /Weekly report/)
    assert.doesNotMatch(one[0]!.summary, /Owner paused/)
    assert.match(one[0]!.summary, /Fix: resume them in Settings > Routines\./)

    const before = JSON.stringify(ctx.scheduler.list())
    collectHealth(ctx, bins)
    assert.equal(JSON.stringify(ctx.scheduler.list()), before) // read-only

    ctx.scheduler.update(a.id, { paused: true }) // owner-paused only: no finding
    assert.equal(ids(collectHealth(ctx, bins)).length, 0)

    ctx.scheduler.update(a.id, { paused: true, pausedBy: 'halt' })
    for (const n of ['x', 'y']) ctx.scheduler.update(mk(n).id, { paused: true, pausedBy: 'halt' })
    assert.equal(ids(collectHealth(ctx, bins))[0]!.title, '3 routines are still paused by Stop all')

    ctx.settings.setHalted(true) // owner just pressed Stop all: they know
    assert.equal(ids(collectHealth(ctx, bins)).length, 0)
  } finally { cleanup() }
})
