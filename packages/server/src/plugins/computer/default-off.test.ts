import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { computerWanted } from './setup.js'

const names = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => buildSnapshot(ctx, ctx.agents.get(id)!, { all: true }).defs.map((d) => d.name)

test('Bot computers are in a new Bot\'s list; with them off for every Bot there are no box tools and nothing wants a runtime', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
    assert.ok(ctx.plugins.defaultIds().includes('computer')) // a new Bot gets everything
    assert.ok(ctx.plugins.defaultIds().includes('code')) // Code mode runs on This Mac: on for every Bot, computer or not
    assert.ok(ctx.agents.create({ name: 'D', instructions: 'x', plugins: ['core'] }) && ctx.agents.create({ name: 'E', instructions: 'x' }).plugins!.includes('computer'))
    assert.equal(computerWanted(ctx), true)
    for (const b of ctx.agents.list()) ctx.agents.update(b.id, { plugins: ['core'] }) // the owner turned them off for every Bot
    const a = ctx.agents.get(ctx.agents.list().find((b) => b.name === 'D')!.id)!
    assert.ok(!a.plugins!.includes('computer'))
    const defs = names(ctx, a.id)
    assert.deepEqual(defs.filter((n) => n.startsWith('box_') || n === 'computer' || n === 'deliver'), [])
    assert.equal(computerWanted(ctx), false) // start() would schedule nothing: no colima / docker / container spawn, no image build
    assert.equal(ctx.plugins.get('computer')!.name, 'Bot computers (containers)')
  } finally { cleanup() }
})

test('an explicit enable survives and turns the runtime on; app-wide off wins', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ['core', 'computer'] })
    ctx.plugins.syncInstalled() // a boot must not strip a saved choice
    assert.ok(ctx.agents.get(a.id)!.plugins!.includes('computer'))
    assert.equal(computerWanted(ctx), true)
    assert.ok(names(ctx, a.id).includes('box_shell'))
    ctx.settings.put({ disabledPlugins: ['computer'] }, 'owner')
    assert.equal(computerWanted(ctx), false)
  } finally { cleanup() }
})
