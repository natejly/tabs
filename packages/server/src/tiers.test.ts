import { normModel } from './providers/models.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_MODEL, REVIEWER_MODEL } from '@boathouse/protocol'
import { tierModel } from './providers/models.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('old anthropic:/fireworks:/custom/bare model ids run on the Claude plan; openai: and local: stay', () => {
  assert.equal(normModel('anthropic:claude-sonnet-5-5'), 'claude-cli:claude-sonnet-5-5')
  assert.equal(normModel('claude-haiku-5-5'), 'claude-cli:claude-haiku-5-5')
  assert.equal(normModel('fireworks:accounts/fireworks/models/glm-5p3'), 'claude-cli:claude-opus-5-6') // the newest Opus of the model list
  assert.equal(normModel('mycorp:some-model'), 'claude-cli:claude-opus-5-6')
  assert.equal(normModel('openai:gpt-6.1-terra'), 'openai:gpt-6.1-terra')
  assert.equal(normModel('local:default'), 'local:default')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ model: 'anthropic:claude-sonnet-5-5' }, 'owner')
    assert.equal(ctx.settings.modelFor(a), 'claude-cli:claude-sonnet-5-5')
    assert.equal(ctx.settings.modelFor({ ...a, model: 'fireworks:x' }), 'claude-cli:claude-opus-5-6')
  } finally { cleanup() }
})
