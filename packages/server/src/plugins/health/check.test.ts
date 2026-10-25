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
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: (main.plugins ?? []).filter((p) => p !== 'google') }) // google is default-on; start without it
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

    ctx.agents.update(main.id, { plugins: [...(ctx.agents.get(main.id)!.plugins ?? []), 'google'] })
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
