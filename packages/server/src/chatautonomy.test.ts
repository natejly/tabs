import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomyPatch, chatStep, chatStepPatch, skipPatch } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from './testutil.js'

test('a chat step overrides the global level for that chat only, and never lifts a blocked surface', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ ...autonomyPatch('high'), approvalModes: { ...autonomyPatch('high').approvalModes, host_shell: 'blocked' } }, 'owner')
    assert.equal(ctx.settings.modeFor(a, 'writes'), 'always-allow')
    const ask = ctx.agents.update(a.id, chatStepPatch('ask'))
    assert.equal(ask.autonomy, 'careful')
    assert.equal(ctx.settings.modeFor(ask, 'writes'), 'needs-approval')
    assert.equal(ctx.settings.modeFor(ask, 'host_shell'), 'blocked')
    assert.equal(ctx.settings.decideFor(ask), false)
    assert.equal(ctx.settings.reviewFor(ask), false)
    const perBot = ctx.agents.update(a.id, { approvalModes: { host_shell: 'always-allow' } })
    assert.equal(ctx.settings.modeFor(perBot, 'host_shell'), 'blocked')
    const review = ctx.agents.update(a.id, chatStepPatch('review'))
    assert.equal(ctx.settings.modeFor(review, 'writes'), 'auto-review')
    assert.equal(ctx.settings.decideFor(review), true)
    assert.equal(ctx.settings.reviewFor(review), true)
  } finally { cleanup() }
})

test('act is not Skip; Skip is its own patch; legacy flag patches keep the chat level honest; a new chat clears it', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const id = ctx.agents.ensureMain().id
    const act = ctx.agents.update(id, chatStepPatch('act'))
    assert.equal(act.skipPermissions, undefined)
    assert.equal(act.autonomy, 'high')
    assert.equal(chatStep(act, 'careful'), 'act')
    const skip = ctx.agents.update(id, skipPatch())
    assert.equal(skip.skipPermissions, true)
    assert.equal(chatStep(skip, 'careful'), 'act')
    assert.equal(ctx.agents.update(id, chatStepPatch('review')).skipPermissions, undefined) // picking a level turns Skip off
    // old client: Skip off alone drops the override, back to the global level
    const off = ctx.agents.update(id, { skipPermissions: false, autoMode: false })
    assert.equal(off.autonomy, undefined)
    assert.equal(chatStep(off, 'careful'), 'ask')
    // old client: Skip on alone reads as 'act'
    assert.equal(ctx.agents.update(id, { skipPermissions: true }).autonomy, 'high')
    // legacy Auto alone follows the global level, and the classifier is off while that level is Ask first
    ctx.agents.update(id, { skipPermissions: false, autoMode: true })
    assert.equal(chatStep(ctx.agents.get(id), 'careful'), 'ask')
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    assert.equal(ctx.settings.autoFor(ctx.agents.get(id)!), false)
    ctx.settings.put({ autonomy: 'balanced', autonomyOverride: false }, 'owner')
    assert.equal(ctx.settings.autoFor(ctx.agents.get(id)!), true)
    assert.equal(ctx.settings.autoFor(ctx.agents.update(id, chatStepPatch('ask'))), false)
    ctx.agents.update(id, chatStepPatch('ask'))
    assert.equal(ctx.agents.fresh(id).autonomy, undefined)
  } finally { cleanup() }
})
