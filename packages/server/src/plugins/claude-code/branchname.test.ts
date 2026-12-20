import assert from 'node:assert/strict'
import { test } from 'node:test'
import { branchPlan, planFrom } from './branchname.js'
import { cancelProg, endProg, lastLine, progOf, startProg } from './gitprogress.js'
import { writerModel } from './prtext.js'

test('semantic naming takes only a known kind, custom takes the model name', () => {
  assert.deepEqual(planFrom({ kind: 'fix', name: 'x' }, 'Fix login', { branchPrefix: 'tabs/', branchNaming: 'semantic' }), { prefix: 'tabs/fix/', title: 'Fix login' })
  assert.deepEqual(planFrom({ kind: '../evil', name: 'x' }, 'Fix login', { branchNaming: 'semantic' }), { prefix: '', title: 'Fix login' })
  assert.deepEqual(planFrom({ kind: 'feat', name: 'add csv export' }, 'Fix login', { branchNaming: 'custom' }), { prefix: '', title: 'add csv export' })
})
test('static naming never asks the model', async () => {
  assert.deepEqual(await branchPlan({} as never, 'a', 'brief', 'Title', { branchPrefix: 'p/' }), { prefix: 'p/', title: 'Title' })
})
test('the writer model must be a provider:id', () => {
  assert.equal(writerModel('openai:gpt-6', 'low'), 'openai:gpt-6')
  assert.equal(writerModel('nonsense', 'low'), 'low')
})
test('progress keeps the last line and cancel aborts', () => {
  assert.equal(lastLine('Writing objects: 10%\rWriting objects: 90%\r', undefined), 'Writing objects: 90%')
  assert.equal(lastLine('\n', 'prev'), 'prev')
  const p = startProg('s1', 'Pushing', 'pre-push')
  p.sink('lint ok\n')
  assert.deepEqual({ ...progOf('s1'), secs: 0 }, { active: true, phase: 'Pushing', hook: 'pre-push', line: 'lint ok', secs: 0 })
  assert.equal(cancelProg('s1'), true)
  assert.equal(p.ac.signal.aborted, true)
  endProg('s1', p)
  assert.equal(progOf('s1').active, false)
})
