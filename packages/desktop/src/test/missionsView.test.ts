import assert from 'node:assert/strict'
import test from 'node:test'
import { controls, NEED_ACTIONS, progress, sortMissions } from '../renderer/src/plugins/missions/lib'

test('controls follow the server rules: pause only while running, resume only from paused or failed/interrupted/budget', () => {
  assert.deepEqual(controls({ status: 'running' }), { pause: true, resume: false, stop: true })
  assert.deepEqual(controls({ status: 'paused' }), { pause: false, resume: true, stop: true })
  assert.equal(controls({ status: 'needs_you', need: { kind: 'budget', text: '' } }).resume, true)
  assert.equal(controls({ status: 'needs_you', need: { kind: 'review', text: '' } }).resume, false)
  assert.equal(controls({ status: 'done' }).stop, false)
})
test('every need kind has an answer the /answer route accepts', () => {
  const ok = new Set(['start', 'discard', 'approve', 'changes', 'replan_approve', 'replan_reject', 'raise', 'resume', 'stop', 'done', 'not_yet'])
  for (const l of Object.values(NEED_ACTIONS)) for (const a of l) assert.ok(ok.has(a.id), a.id)
})
test('progress and order: open needs first, finished last', () => {
  const m = (id: string, status: string, createdAt: number) => ({ id, status, createdAt, plan: [{ status: 'done' }, { status: 'pending' }] }) as never
  assert.equal(progress(m('a', 'running', 1)), '1 of 2 steps done')
  assert.deepEqual(sortMissions([m('d', 'done', 3), m('r', 'running', 2), m('n', 'needs_you', 1)]).map((x) => x.id), ['n', 'r', 'd'])
})
