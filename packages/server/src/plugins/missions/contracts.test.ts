import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkValues, parseReturns } from './plan.js'

test('typed returns: parsed from name:type, checked on the way back', () => {
  const rs = parseReturns(['count:number', 'ok:boolean', 'note'])
  assert.deepEqual(rs, [{ name: 'count', type: 'number' }, { name: 'ok', type: 'boolean' }, { name: 'note', type: 'string' }])
  assert.deepEqual(checkValues(rs, '{"count":3,"ok":true,"note":"hi"}'), { count: 3, ok: true, note: 'hi' })
  assert.throws(() => checkValues(rs, '{"count":"3","ok":true,"note":"hi"}'), /values\.count" must be a number/)
  assert.throws(() => checkValues(rs, 'nope'), /JSON object/)
  assert.deepEqual(checkValues([], undefined), {}) // no contract: anything goes
})

test('step contract: a worktree needs a workspace and a plain ref, a limit is 1 to 1440 minutes', async () => {
  const { checkSteps } = await import('./plan.js')
  const s = { id: 's1', title: 't', brief: 'b', assigneeId: 'a', dependsOn: [], expect: '', review: false, effects: [], status: 'pending', attempts: 0, workspace: '/tmp/x' } as never as Parameters<typeof checkSteps>[0][0]
  checkSteps([{ ...s, baseRef: 'origin/build', timeoutMin: 30 }], ['a'])
  assert.throws(() => checkSteps([{ ...s, baseRef: '--upload-pack=x' }], ['a']), /plain git ref/)
  assert.throws(() => checkSteps([{ ...s, workspace: undefined, baseRef: 'main' }], ['a']), /plain git ref/)
  assert.throws(() => checkSteps([{ ...s, timeoutMin: 5000 }], ['a']), /1 to 1440/)
})
