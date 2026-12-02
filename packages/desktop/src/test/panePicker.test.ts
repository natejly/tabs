import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kindLabel, matchesQuery, moveActive, pickerSections, startIndex } from '../renderer/src/lib/panePicker'
import type { StageItem } from '../renderer/src/lib/stage'

const it = (kind: string, ref: string, botId = 'me'): StageItem => ({ id: `${kind}:${ref}`, kind, ref, botId, title: ref } as StageItem)
const base = { title: (i: StageItem) => i.title, url: (i: StageItem) => (i.kind === 'web' ? `https://${i.ref}.example.com` : undefined), theirs: (i: StageItem) => i.kind === 'botweb', who: (i: StageItem) => i.botId }

test('matchesQuery needs every word, in the title, address or type', () => {
  assert.ok(matchesQuery('', 'x'))
  assert.ok(matchesQuery('docs exam', 'Docs', 'https://example.com'))
  assert.ok(matchesQuery('web page', 'x', undefined, kindLabel({ kind: 'web' })))
  assert.ok(!matchesQuery('docs nope', 'Docs'))
})

test('pickerSections: yours first, one section per Bot, minus what is shown and the New tab', () => {
  const tabs = [it('web', 'a'), it('botweb', 'k1', 'b1'), it('file', 'notes'), it('botweb', 'k2', 'b2'), it('botweb', 'k3', 'b1'), it('newtab', 'n')]
  const all = pickerSections({ ...base, tabs, shown: new Set(), query: '' })
  assert.deepEqual(all.map((s) => [s.key, s.items.map((i) => i.ref)]), [['mine', ['a', 'notes']], ['bot:b1', ['k1', 'k3']], ['bot:b2', ['k2']]])
  const some = pickerSections({ ...base, tabs, shown: new Set(['web:a', 'botweb:k2']), query: '' })
  assert.deepEqual(some.map((s) => s.key), ['mine', 'bot:b1'])
  assert.deepEqual(pickerSections({ ...base, tabs, shown: new Set(), query: 'notes' }).map((s) => s.items.map((i) => i.ref)), [['notes']])
  assert.deepEqual(pickerSections({ ...base, tabs, shown: new Set(), query: 'zzz' }), [])
})

test('startIndex: New tab (0) until a search has a match', () => {
  assert.equal(startIndex('', 4), 0)
  assert.equal(startIndex('no', 1), 0)
  assert.equal(startIndex('no', 3), 1)
})

test('moveActive: left/right step, up/down pick the nearest box in the next row', () => {
  const b = (left: number, top: number) => ({ left, top, width: 100, height: 60 })
  const boxes = [b(0, 0), b(110, 0), b(220, 0), b(0, 70), b(110, 70)]
  assert.equal(moveActive(0, 'ArrowLeft', boxes), null)
  assert.equal(moveActive(0, 'ArrowRight', boxes), 1)
  assert.equal(moveActive(1, 'ArrowDown', boxes), 4)
  assert.equal(moveActive(2, 'ArrowDown', boxes), 4) // nearest centre in the row below
  assert.equal(moveActive(4, 'ArrowUp', boxes), 1)
  assert.equal(moveActive(4, 'ArrowDown', boxes), null)
})
