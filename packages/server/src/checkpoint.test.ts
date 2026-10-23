import assert from 'node:assert/strict'
import { test } from 'node:test'
import { failDownstream, irreversible, nextStep, resumeNote, stepsFrom, stuck, type Checkpoint } from './checkpoint.js'
import { factsIn } from './plugins/memory/facts.js'

test('a list with no dependsOn is a chain; the first unfinished ready step is next', () => {
  const steps = stepsFrom([
    { content: 'one', status: 'completed', result: 'did one' },
    { content: 'two', status: 'in_progress' },
    { content: 'three', status: 'pending' },
  ])
  assert.deepEqual(steps.map((s) => s.dependsOn), [[], ['s1'], ['s2']])
  assert.equal(nextStep(steps)?.id, 's2')
  const failed = failDownstream(steps, 's2', 'nope')
  assert.equal(failed[1].status, 'failed')
  assert.equal(failed[2].status, 'failed')
  assert.match(failed[2].result ?? '', /Failed: an earlier step failed/)
  assert.equal(failed[0].status, 'completed')
  assert.equal(nextStep(failed), undefined)
})

test('explicit dependsOn is a DAG: a failed step fails only what waits on it', () => {
  const steps = stepsFrom([
    { id: 'a', content: 'root', status: 'in_progress', dependsOn: [] },
    { id: 'b', content: 'other', status: 'pending', dependsOn: [] },
    { id: 'c', content: 'after a', status: 'pending', dependsOn: ['a'] },
  ])
  assert.equal(nextStep(steps)?.id, 'a')
  const failed = failDownstream(steps, 'a', 'boom')
  assert.equal(failed.find((s) => s.id === 'b')!.status, 'pending')
  assert.equal(failed.find((s) => s.id === 'c')!.status, 'failed')
  assert.equal(stuck(stepsFrom([
    { id: 'a', content: 'a', status: 'pending', dependsOn: ['b'] },
    { id: 'b', content: 'b', status: 'pending', dependsOn: ['a'] },
  ])), true)
})

test('irreversible is send, spend, delete, or a destructive command', () => {
  assert.equal(irreversible('box_shell', { command: 'echo hi' }, {}), false)
  assert.equal(irreversible('box_shell', { command: 'rm -rf /tmp/x' }, {}), true)
  assert.equal(irreversible('pay_vendor', {}, {}), true)
  assert.equal(irreversible('send_thing', {}, { outbound: true }), true)
  assert.equal(irreversible('box_shell', { command: 'echo hi' }, { destructive: true }), true)
})

test('resume note names the next step and completed results', () => {
  const cp: Checkpoint = {
    sessionId: 's', source: 'user', effects: [],
    todos: stepsFrom([
      { content: 'one', status: 'completed', result: 'did one' },
      { content: 'two', status: 'pending' },
    ]),
  }
  const note = resumeNote(cp)
  assert.match(note, /Next: s2 two/)
  assert.match(note, /did one/)
  assert.match(note, /Do not repeat/)
})

test('facts: preferences and facts are kept, questions and trivial likes are not', () => {
  assert.deepEqual(factsIn('I prefer oat milk.'), ['I prefer oat milk.'])
  assert.deepEqual(factsIn('My name is Nate'), ['My name is Nate'])
  assert.deepEqual(factsIn('I like it'), [])
  assert.deepEqual(factsIn('Do I prefer tea?'), [])
  assert.deepEqual(factsIn('hello'), [])
})
