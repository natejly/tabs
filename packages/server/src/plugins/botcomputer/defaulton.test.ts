import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { migrateDefaultOn } from './defaulton.js'
import botcomputer from './index.js'
import { logActivity } from './state.js'

const has = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => ctx.agents.get(id)!.plugins!.includes('botcomputer')

test('a new Bot has its own computer on, and the app-wide switch still turns it off', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
    assert.ok(ctx.plugins.defaultIds().includes('botcomputer'))
    const a = ctx.agents.create({ name: 'N', instructions: 'x' })
    assert.ok(has(ctx, a.id))
    assert.ok(ctx.plugins.activeFor(a).some((m) => m.id === 'botcomputer'))
    ctx.settings.put({ disabledPlugins: ['botcomputer'] }, 'owner')
    assert.equal(ctx.plugins.status(ctx.plugins.get('botcomputer')!).state, 'needs_connection')
    assert.ok(!ctx.plugins.activeFor(a).some((m) => m.id === 'botcomputer'))
  } finally { cleanup() }
})

test('stored Bots that never chose get a computer once; a Bot the owner turned it off for, or took it away from, stays off', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const without = (name: string) => { const a = ctx.agents.create({ name, instructions: 'x' }); return ctx.agents.update(a.id, { plugins: a.plugins!.filter((p) => p !== 'botcomputer') }) }
    const never = without('Never'), toggled = without('Toggled'), used = without('Used'), on = ctx.agents.create({ name: 'On', instructions: 'x' })
    const app = createApp(ctx, 'tok')
    const set = (id: string, enabled: boolean) => app.request(`/api/apps/botcomputer/agents/${id}`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) })
    assert.equal((await set(toggled.id, true)).status, 200)
    assert.equal((await set(toggled.id, false)).status, 200) // the owner's switch: audited
    logActivity(ctx, used.id, 'run', 'npm test') // had a computer before; it is off now
    logActivity(ctx, never.id, 'settings', 'Owner added a github watch "x"') // a watch logs here too: not a choice about the computer
    migrateDefaultOn(ctx)
    assert.deepEqual([never, toggled, used, on].map((a) => has(ctx, a.id)), [true, false, false, true])
    // once: a Bot the owner takes it from afterwards is left alone on the next boot
    ctx.agents.update(never.id, { plugins: ctx.agents.get(never.id)!.plugins!.filter((p) => p !== 'botcomputer') })
    await botcomputer.migrate!(ctx)
    assert.equal(has(ctx, never.id), false)
  } finally { cleanup() }
})
