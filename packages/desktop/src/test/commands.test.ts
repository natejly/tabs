import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCommand, matchCommands, modelChoices, parseCommand, pickModel } from '../renderer/src/lib/commands'

test('parseCommand: name, args, case, non-commands', () => {
  assert.deepEqual(parseCommand('/clear'), { name: 'clear', args: '' })
  assert.deepEqual(parseCommand('/Remember likes  tea'), { name: 'remember', args: 'likes  tea' })
  assert.deepEqual(parseCommand('/model default'), { name: 'model', args: 'default' })
  for (const t of ['hello /clear', '/usr/bin/env', '/', '', ' /clear', '/ clear']) assert.equal(parseCommand(t), null, t)
})

test('aliases and advanced filtering', () => {
  assert.equal(findCommand('new', false)?.name, 'clear')
  assert.equal(findCommand('model', false), undefined)
  assert.equal(findCommand('model', true)?.name, 'model')
  assert.equal(findCommand('nope', true), undefined)
  assert.ok(!matchCommands('', false).some((c) => c.name === 'model'))
  assert.ok(matchCommands('', true).some((c) => c.name === 'model'))
  assert.deepEqual(matchCommands('c', false).map((c) => c.name), ['clear', 'context', 'computer'])
  assert.deepEqual(matchCommands('ne', false).map((c) => c.name), ['clear'])
  assert.deepEqual(matchCommands('zz', true), [])
})

const M = [{ id: 'anthropic:claude-sonnet-5-5', label: 'Sonnet 5.5 · Anthropic' }, { id: 'openai:gpt-x', label: 'GPT X · OpenAI' }]
test('/model choices come only from the provider list', () => {
  assert.deepEqual(modelChoices(M, '').map((m) => m.id), ['default', ...M.map((m) => m.id)])
  assert.deepEqual(modelChoices(M, 'gpt').map((m) => m.id), ['openai:gpt-x'])
  assert.equal(pickModel(M, 'anthropic:claude-sonnet-5-5')?.id, 'anthropic:claude-sonnet-5-5')
  assert.equal(pickModel(M, 'gpt-x')?.id, 'openai:gpt-x')
  assert.equal(pickModel(M, 'made-up'), undefined)
})
