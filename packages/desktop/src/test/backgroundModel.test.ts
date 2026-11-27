import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BackgroundModelInfo } from '@boathouse/protocol'
import { backgroundGroups, fixMode, initialChoice } from '../renderer/src/lib/backgroundModel'

const info = (o: Partial<BackgroundModelInfo> = {}): BackgroundModelInfo => ({ options: [{ id: 'anthropic:a', label: 'A' }, { id: 'openai:b', label: 'B' }], stored: 'x', blocked: false, ...o })

test('the Background model picker never lists OpenCode models (the Claude plan is allowed), and drops a group that empties', () => {
  const groups = [
    { label: 'Anthropic', options: [{ id: 'anthropic:a', label: 'A' }, { id: 'claude-cli:claude-opus-5-5', label: 'Plan' }] },
    { label: 'Claude plan', options: [{ id: 'claude-cli:claude-sonnet-5-5', label: 'Plan 2' }] },
    { label: 'OpenCode', options: [{ id: 'opencode:p/m', label: 'OC' }] },
  ]
  assert.deepEqual(backgroundGroups(groups), [
    { label: 'Anthropic', options: [{ id: 'anthropic:a', label: 'A' }, { id: 'claude-cli:claude-opus-5-5', label: 'Plan' }] },
    { label: 'Claude plan', options: [{ id: 'claude-cli:claude-sonnet-5-5', label: 'Plan 2' }] },
  ])
})

test('the fix preselects the cheapest pick the server suggested, else the first option', () => {
  assert.equal(initialChoice(info({ suggested: 'openai:b' })), 'openai:b')
  assert.equal(initialChoice(info({ suggested: 'gone:x' })), 'anthropic:a')
  assert.equal(initialChoice(info()), 'anthropic:a')
  assert.equal(initialChoice(info({ options: [] })), undefined)
})

test('no connected API-key model: a link to Settings instead of an empty select', () => {
  assert.equal(fixMode(null), 'loading')
  assert.equal(fixMode(info({ options: [] })), 'no-key')
  assert.equal(fixMode(info()), 'pick')
})
