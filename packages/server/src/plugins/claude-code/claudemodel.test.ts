import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { ccModel, claudeChoices, claudeCodingModel, cliCatalog, isClaudeModel } from './claudemodel.js'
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

test('Claude Code is handed a family word as that family\'s newest full id; exact ids and Default go as given', () => {
  assert.equal(ccModel('opus'), 'claude-opus-5-6') // the CLI's own `opus` was Opus 5.5 with 5.6 out (2.1.352)
  assert.equal(ccModel('sonnet'), 'claude-sonnet-5-6')
  assert.equal(ccModel('fable'), 'claude-fable-5-2')
  assert.equal(ccModel('opus[1m]'), 'claude-opus-5-6[1m]')
  assert.equal(ccModel('claude-opus-5-5'), 'claude-opus-5-5', 'a pinned version is never moved')
  assert.equal(ccModel('claude-opus-9-9'), 'claude-opus-9-9')
  assert.equal(ccModel('default'), 'default')
  assert.equal(ccModel('nosuchfamily'), 'nosuchfamily')
  assert.equal(ccModel(undefined), undefined)
})

test('the Claude Code model menu names a family word for what it runs and offers every listed model by exact id', () => {
  // The start of what Claude Code 2.1.352 listed: `opus` shown as "Opus 5.5".
  const menu = claudeChoices([{ id: 'opus', label: 'Opus 5.5' }, { id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'sonnet', label: 'Sonnet 5.5' }, { id: 'claude-opus-5', label: 'Opus 5' }])
  assert.deepEqual(menu.map((m) => [m.id, m.label]), [
    ['opus', 'Newest Opus'], ['claude-fable-5-2', 'Fable 5.2'], ['sonnet', 'Newest Sonnet'], ['claude-opus-5', 'Opus 5'],
    ['claude-opus-5-6', 'Opus 5.6'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['claude-haiku-5-5', 'Haiku 5.5'], ['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'],
  ])
  assert.equal((menu[0] as { description?: string }).description, 'Now Opus 5.6')
})
