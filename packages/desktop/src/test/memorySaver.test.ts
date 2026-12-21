import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canDiscard, dueForDiscard, type TabFacts } from '../shared/memorySaver'

const base: TabFacts = { active: false, idleMs: 121 * 60_000, afterMinutes: 120, audible: false, muted: false, capturing: false, botHas: false, unrestorable: false, dirty: false, discarded: false }
test('memory saver: an idle background tab is discarded after the interval', () => {
  assert.equal(canDiscard(base), true)
  assert.equal(canDiscard({ ...base, idleMs: 119 * 60_000 }), false)
  assert.equal(canDiscard({ ...base, afterMinutes: 240 }), false)
})
test('memory saver: never the tab in front, one already discarded, or one with nothing to come back to', () => {
  for (const o of [{ active: true }, { discarded: true }, { unrestorable: true }]) assert.equal(canDiscard({ ...base, ...o }), false, JSON.stringify(o))
})
test('memory saver: never audio, capture, a Bot, or unsent or unknown form input', () => {
  for (const o of [{ audible: true }, { muted: true }, { capturing: true }, { botHas: true }, { dirty: true }, { dirty: null }]) assert.equal(canDiscard({ ...base, ...o }), false, JSON.stringify(o))
  const { dirty: _d, ...rest } = base
  assert.equal(dueForDiscard(rest), true)
  assert.equal(dueForDiscard({ ...rest, botHas: true }), false)
})

import { codeSessionOf } from '../shared/codeTarget'
test('code target: the session in front, else the last of this Bot, never its diff, task or terminal tabs', () => {
  const it = (id: string, kind: string, ref: string, botId = 'b1') => ({ id, kind, ref, botId, title: ref })
  const items = [it('code:s1', 'code', 's1'), it('code:term:t', 'code', 'term:t'), it('code:s2', 'code', 's2'), it('web:w', 'web', 'w'), it('code:x', 'code', 'x', 'b2')]
  assert.equal(codeSessionOf(items, 'code:s1', 'b1')?.id, 's1')
  assert.equal(codeSessionOf(items, 'web:w', 'b1')?.id, 's2')
  assert.equal(codeSessionOf(items, 'code:term:t', 'b1')?.id, 's2')
  assert.equal(codeSessionOf(items, null, 'b3'), null)
})
