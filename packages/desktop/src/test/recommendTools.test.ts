import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyToolChoices, recommendTools } from '../renderer/src/lib/recommendTools'

test('recommendTools: base set, plus rules from the description and the template', () => {
  assert.deepEqual(recommendTools(''), []) // folded plugins (web, memory, files, ...) are always on, so never offered
  const c = recommendTools('Fix bugs in my repo and open a PR')
  for (const id of ['code', 'computer']) assert.ok(c.includes(id), id)
  const i = recommendTools('Keep my inbox tidy and manage my calendar')
  for (const id of ['google', 'meetings']) assert.ok(i.includes(id), id)
  assert.ok(!i.includes('code'))
  assert.ok(recommendTools('Research', ['code', 'not-a-choice']).includes('code'))
  assert.ok(!recommendTools('', ['not-a-choice']).includes('not-a-choice'))
  assert.ok(!recommendTools('daily report on the web', ['memory', 'routines', 'canvas']).some((id) => ['web', 'memory', 'files', 'canvas', 'routines'].includes(id)))
})

test('applyToolChoices keeps non-choice defaults and applies the reviewed checks', () => {
  assert.deepEqual(applyToolChoices(['core', 'web', 'memory', 'crew', 'mac'], ['google']), ['core', 'web', 'memory', 'crew', 'google']) // folded ids pass through; mac is a choice, so unchecking drops it
})
