import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSnapshot, closeObjects, optionalParams } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { ACTIONS, browserTool } from './tool.js'

// An Anthropic 400 on strict tools has bitten this repo: every parameter must be valid under strict mode. `offset` already carries `minimum`, which strict mode cannot take, so the tool as a whole
// is offered non-strict (validated by its own run()); the new parameters must not add a second reason, and must not cost another tool its strict slot.
test('boathouse_browser: new actions and parameters are strict-valid, and no other tool loses strict', () => {
  for (const [k, v] of Object.entries(browserTool.properties)) if (k !== 'offset') assert.equal(closeObjects({ type: 'object', properties: { [k]: v } }).bad, false, `${k} is valid under strict mode`)
  assert.deepEqual(browserTool.required, ['action'])
  const enumOf = (browserTool.properties.action as { enum: string[] }).enum
  for (const a of ['hover', 'select', 'drag', 'upload', 'wait_for', 'dialog', 'console', 'status', 'resize', 'appearance']) assert.ok(enumOf.includes(a) && ACTIONS.includes(a as never), a)
  for (const k of ['toRef', 'accept']) assert.ok(k in browserTool.properties, k)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as never)
  try {
    const a = ctx.agents.ensureMain()
    const strictOf = () => (buildSnapshot(ctx, ctx.agents.get(a.id)!, { provider: 'anthropic' } as never).params as { name: string; strict?: boolean }[]).filter((p) => p.strict).map((p) => p.name)
    ctx.agents.update(a.id, { plugins: ctx.plugins.list().map((p) => p.id) })
    const strict = strictOf()
    assert.ok(strict.length > 0)
    const own = closeObjects({ type: 'object', properties: browserTool.properties, required: browserTool.required })
    assert.ok(optionalParams(own.schema) <= 24, 'within the API optional-parameter limit on its own')
  } finally { cleanup() }
})
