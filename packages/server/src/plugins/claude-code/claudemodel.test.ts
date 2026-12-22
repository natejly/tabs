import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { claudeCodingModel, cliCatalog, isClaudeModel } from './claudemodel.js'
import { isClaudeModel as fromIntent } from './intent.js'

test('a Bot\'s coding model reaches Claude Code only when it is a Claude alias or claude-* id and the Bot\'s coding engine is Claude Code (or unset)', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const id = ctx.agents.ensureMain().id
    const model = (codingModel: string, codingEngine = ''): string | undefined => { ctx.agents.update(id, { codingModel, codingEngine: codingEngine as never }); return claudeCodingModel(ctx, { agentId: id }) }
    assert.equal(model('opus'), 'opus')
    assert.equal(model('claude-opus-4-8'), 'claude-opus-4-8')
    assert.equal(model('sonnet', 'claude-code'), 'sonnet')
    assert.equal(model('grok-4.7-high'), undefined) // a Cursor id is never Claude Code's
    assert.equal(model('gpt-5.5'), undefined)
    assert.equal(model('claude-opus-5-5-medium', 'cursor-cli'), undefined) // the Bot's engine is Cursor: its ids are Cursor's
    assert.equal(model('opus', 'grok'), undefined)
    assert.equal(model(''), undefined)
    assert.equal(fromIntent, isClaudeModel)
  } finally { cleanup() }
})

test('what Claude Code lists becomes full model ids: a row that is an id, or the id its alias resolves to; bare aliases add nothing', () => {
  assert.deepEqual(cliCatalog([
    { id: 'default', label: 'Default (recommended)', resolved: 'claude-opus-5-6[1m]' },
    { id: 'opus', label: 'Opus', resolved: 'claude-opus-5-6' },
    { id: 'sonnet', label: 'Sonnet', resolved: 'claude-sonnet-5-5' },
    { id: 'claude-fable-5-2', label: 'Fable 5.2' },
    { id: 'haiku', label: 'Haiku' }, // an older CLI: no resolved id
    { id: 'weird', label: 'x', resolved: 'not a model' },
  ]), [{ id: 'claude-opus-5-6' }, { id: 'claude-sonnet-5-5' }, { id: 'claude-fable-5-2' }])
  assert.deepEqual(cliCatalog([]), [])
})
