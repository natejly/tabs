import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stageInit, stageReducer, type StageAction, type StageState } from '../renderer/src/lib/stage'
import { panelStep } from '../renderer/src/plugins/claude-code/tab/panelKeep'

const open = (kind: string, ref: string, beside = false): StageAction => ({ t: 'open', beside, item: { kind, ref, botId: 'b', title: ref } })
/** Run actions through the reducer and the memory, bringing back what the memory asks for. */
const run = (actions: StageAction[]): StageState => {
  let s = stageInit, kept = {}
  for (const a of actions) {
    let next = stageReducer(s, a)
    const r = panelStep(s, next, kept)
    kept = r.kept
    if (r.restore) { const after = stageReducer(next, { t: 'group', ...r.restore }); kept = panelStep(next, after, kept).kept; next = after }
    s = next
  }
  return s
}
const two = [open('code', 's1'), open('web', 'p1', true), open('code', 's2'), open('web', 'p2', true)]

test('returning to a session brings back what was beside it, after another session took the split', () => {
  assert.deepEqual(run([...two, { t: 'focus', id: 'code:s1' }]).split?.ids, ['code:s1', 'web:p1'])
  assert.deepEqual(run([...two, { t: 'focus', id: 'code:s1' }, { t: 'focus', id: 'code:s2' }]).split?.ids, ['code:s2', 'web:p2'])
})

test('a panel the owner left, or whose tab is closed, stays gone', () => {
  const left: StageAction[] = [open('code', 's1'), open('web', 'p1', true), { t: 'focus', id: 'code:s1' }, { t: 'unsplit' }, open('code', 's2'), { t: 'focus', id: 'code:s1' }]
  assert.equal(run(left).split, null)
  assert.equal(run([...two, { t: 'close', id: 'web:p1' }, { t: 'focus', id: 'code:s1' }]).split?.ids.includes('web:p1'), false)
})

test('opening beside while the empty pane has the keyboard fills it', () => {
  const s = run([open('code', 's1'), { t: 'split', edge: 'right' }, open('web', 'p1', true)])
  assert.deepEqual(s.split?.ids, ['code:s1', 'web:p1'])
})
