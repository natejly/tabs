import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TurnState } from '../../tools/types.js'
import { checkDone, diffObs, elementLines, observe, sig, stepFeedback, type Observation } from './feedback.js'

const turn = (): TurnState => ({ quiet: false, tainted: false, sources: new Set(), source: 'user' })
const obs = (map: string): Observation => ({ title: 'Shop', url: 'https://x.test/', focus: '', elements: elementLines(map), shot: sig(map), dialog: '' })

test('elementLines also reads the unnumbered text lines of a readable map, keeping their marker', () => {
  const map = ['  · heading "Order placed"', '[1] button "Go" [10,70,80,24]', '  · paragraph "Thanks"'].join('\n')
  assert.deepEqual(elementLines(map), ['· heading "Order placed"', 'button "Go" [10,70,80,24]', '· paragraph "Thanks"'])
})

test('a change that only the text shows is reported: new and gone text lines', () => {
  const a = obs('  · heading "Cart"\n[1] button "Go" [1,1,1,1]')
  const b = obs('  · heading "Order placed"\n[1] button "Go" [1,1,1,1]')
  const d = diffObs(a, b)
  assert.match(d, /New: · heading "Order placed"/)
  assert.match(d, /Gone: · heading "Cart"/)
})

test('the text signature stands in for the picture: a tree that changed only in numbering still counts as a change', () => {
  const a = obs('[1] button "Go" [1,1,1,1]')
  const b = obs('[2] button "Go" [1,1,1,1]')
  assert.notEqual(a.shot, b.shot)
  assert.equal(diffObs(a, b), 'The screen changed (no page-map difference).')
  assert.equal(diffObs(a, obs('[1] button "Go" [1,1,1,1]')), '')
})

test('tree feedback speaks of the text below, not a screenshot', () => {
  const t = turn()
  observe(t, obs('[1] button "Go" [1,1,1,1]'))
  const text = stepFeedback(t, 'k', obs('  · status "Saved"\n[1] button "Go" [1,1,1,1]'), 'a saved message', true)
  assert.match(text, /screen text below/)
  assert.ok(!/screenshot/.test(text), text)
  assert.match(stepFeedback(turn(), 'k', obs('x'), 'e'), /screenshot and page map/) // full mode keeps its wording
})

test('done accepts evidence found in a text line', () => {
  const t = turn()
  const map = '  · heading "Order placed"\n[1] button "Go" [1,1,1,1]'
  assert.equal(checkDone(t, 'Order placed', obs(map), map).ok, true)
  assert.equal(checkDone(t, 'Order shipped', obs(map), map).ok, false)
})
