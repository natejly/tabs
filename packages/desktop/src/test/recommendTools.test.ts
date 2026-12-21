import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ALL_TOOLS, TOOL_CHOICES, applyToolChoices } from '../renderer/src/lib/recommendTools'

test('a new Bot starts with every tool choice checked, outside accounts included', () => {
  assert.deepEqual(ALL_TOOLS, TOOL_CHOICES.map((c) => c.id))
  for (const id of ['computer', 'mac', 'python', 'selfimprove', 'google', 'meetings', 'imessage', 'vault']) assert.ok(ALL_TOOLS.includes(id), id)
  assert.ok(!ALL_TOOLS.some((id) => ['web', 'memory', 'files', 'canvas', 'routines', 'code'].includes(id))) // folded into Core: always on, no checkbox
})

test('applyToolChoices keeps non-choice defaults and applies the reviewed checks', () => {
  assert.deepEqual(applyToolChoices(['core', 'web', 'memory', 'crew', 'mac'], ['google']), ['core', 'web', 'memory', 'crew', 'google']) // folded ids pass through; mac is a choice, so unchecking drops it
  assert.deepEqual(applyToolChoices(['core', 'web', 'mac', 'google', 'watches'], ALL_TOOLS).slice(0, 3), ['core', 'web', 'watches']) // nothing unchecked: every default stays
})

test('unchecking a tool wins: the reviewed list is what gets stored', () => {
  const p = applyToolChoices(['core', 'web', 'mac'], ALL_TOOLS.filter((x) => x !== 'mac'))
  assert.ok(!p.includes('mac'))
  for (const id of ['computer', 'web']) assert.ok(p.includes(id), id)
})
