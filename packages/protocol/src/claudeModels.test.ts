import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLAUDE_DEFAULT_ID, CLAUDE_SEED, claudeLabel, claudeParts, customModelId, DEFAULT_MODEL, idFromDisplay, isClaudeId, latestPerFamily, mergeClaudeIds } from './index.js'

test('the default and the seed come from the one registry, and Opus 5.6 is seeded', () => {
  assert.equal(DEFAULT_MODEL, `claude-cli:${CLAUDE_DEFAULT_ID}`)
  assert.ok((CLAUDE_SEED as readonly string[]).includes('claude-opus-5-6'))
})

test('an unknown but well-formed id is accepted and parsed; junk is not', () => {
  for (const id of ['claude-opus-5-6', 'claude-opus-7-1', 'claude-newfamily-1', 'claude-haiku-4-5-20251001', 'claude-opus-5-6[1m]']) assert.ok(isClaudeId(id), id)
  for (const id of ['opus', 'claude-', 'claude opus', 'gpt-5', 'claude-_x']) assert.ok(!isClaudeId(id), id)
  assert.deepEqual(claudeParts('claude-opus-7-1'), { family: 'opus', major: 7, minor: 1 })
  assert.deepEqual(claudeParts('claude-haiku-4-5-20251001'), { family: 'haiku', major: 4, minor: 5 })
  assert.deepEqual(claudeParts('claude-3-5-sonnet-20240620'), { family: 'sonnet', major: 3, minor: 5 })
  assert.equal(claudeLabel('claude-opus-5-6'), 'Claude Opus 5.6')
  assert.equal(claudeLabel('claude-opus-5-6[1m]'), 'Claude Opus 5.6 (1M)')
  assert.equal(claudeLabel('claude-newfamily-1'), 'Claude Newfamily 1')
})

test('an alias display name turns back into its full id', () => {
  assert.equal(idFromDisplay('opus', 'Opus 5.6'), 'claude-opus-5-6')
  assert.equal(idFromDisplay('sonnet', 'Sonnet 5.6'), 'claude-sonnet-5-6')
  assert.equal(idFromDisplay('fable[1m]', 'Fable 5.2 (1M context)'), 'claude-fable-5-2')
  assert.equal(idFromDisplay('opus', 'Opus'), undefined)
  assert.equal(idFromDisplay('default', 'Default (recommended)'), undefined)
})

test('merge dedupes, drops malformed ids and orders by family then newest version', () => {
  const got = mergeClaudeIds(['claude-sonnet-5-5', 'claude-opus-5-5', ' claude-opus-5-6 ', 'claude-haiku-4-5-20251001', 'claude-opus-5-6', 'bogus id', 'claude-fable-5-2', 'claude-haiku-5-5', 'claude-opus-4-8'], [])
  assert.deepEqual(got, ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-4-8', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001'])
  assert.deepEqual(mergeClaudeIds([]), [...CLAUDE_SEED]) // nothing discovered: the seed, already in order
  assert.deepEqual([...latestPerFamily(got)], ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
})

test('a typed custom id becomes a stored provider:id, or is refused', () => {
  assert.equal(customModelId('claude-opus-5-7'), 'claude-cli:claude-opus-5-7')
  assert.equal(customModelId(' claude-cli:claude-opus-5-6 '), 'claude-cli:claude-opus-5-6')
  assert.equal(customModelId('openai:gpt-6-astra'), 'openai:gpt-6-astra')
  for (const bad of ['', 'opus 5.6', 'gpt-6', 'claude-cli:gpt-6', 'claude-nonesuch', ':x', 'x:']) assert.equal(customModelId(bad), undefined, bad)
})
