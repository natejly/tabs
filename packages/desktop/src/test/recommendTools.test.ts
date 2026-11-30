import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyToolChoices, recommendTools } from '../renderer/src/lib/recommendTools'

test('recommendTools: default-on set, plus rules from the description and the template', () => {
  assert.deepEqual(recommendTools(''), ['computer', 'mac', 'python', 'selfimprove']) // folded plugins (web, memory, files, ...) are always on, so never offered
  for (const id of ['google', 'meetings', 'imessage', 'vault']) assert.ok(!recommendTools('').includes(id), id) // outside-account access stays opt-in
  const c = recommendTools('Fix bugs in my repo and open a PR')
  for (const id of ['computer', 'mac']) assert.ok(c.includes(id), id)
  const i = recommendTools('Keep my inbox tidy and manage my calendar')
  for (const id of ['google', 'meetings']) assert.ok(i.includes(id), id)
  assert.ok(i.includes('python')) // default on
  assert.ok(!recommendTools('Research', ['code', 'not-a-choice']).includes('code')) // Code mode is always on: no checkbox
  assert.ok(!recommendTools('', ['not-a-choice']).includes('not-a-choice'))
  assert.ok(!recommendTools('daily report on the web', ['memory', 'routines', 'canvas']).some((id) => ['web', 'memory', 'files', 'canvas', 'routines'].includes(id)))
})

test('applyToolChoices keeps non-choice defaults and applies the reviewed checks', () => {
  assert.deepEqual(applyToolChoices(['core', 'web', 'memory', 'crew', 'mac'], ['google']), ['core', 'web', 'memory', 'crew', 'google']) // folded ids pass through; mac is a choice, so unchecking drops it
})

test('unchecking a default-on tool wins: the reviewed list is what gets stored', () => {
  const shown = recommendTools('').filter((x) => x !== 'mac')
  const p = applyToolChoices(['core', 'web', 'mac'], shown)
  assert.ok(!p.includes('mac'))
  for (const id of ['computer', 'web']) assert.ok(p.includes(id), id)
})
