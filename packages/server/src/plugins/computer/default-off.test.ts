import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { computerWanted } from './setup.js'

const names = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => buildSnapshot(ctx, ctx.agents.get(id)!, { all: true }).defs.map((d) => d.name)

test('Bot computers are off by default: not in the default list, no box tools, nothing wants a runtime', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.plugins.extraDefaults = [] // production defaults, not the suite's
    assert.ok(!ctx.plugins.defaultIds().includes('computer'))
    assert.ok(ctx.plugins.defaultIds().includes('code')) // Code mode runs on This Mac: on for every Bot, computer or not
    ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['core'] }) // the suite's main Bot has computers
    const a = ctx.agents.create({ name: 'N', instructions: 'x' })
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
