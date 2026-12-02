import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stageInit, stageReducer, type OpenItem, type StageState } from '../renderer/src/lib/stage'

const web = (ref: string, opener?: string): OpenItem => ({ kind: 'web', ref, botId: 'b', title: ref, ...(opener ? { opener } : {}) })
const ids = (s: StageState) => s.items.map((i) => i.ref)

test('a background tab opens after its opener and earlier background tabs, and leaves the current tab alone', () => {
  let s = stageReducer(stageInit, { t: 'open', item: web('a') })
  s = stageReducer(s, { t: 'open', item: web('z') })
  s = stageReducer(s, { t: 'focus', id: 'web:a' })
  const cur = s.current
  s = stageReducer(s, { t: 'open', item: web('b1', s.current!), focus: false })
  s = stageReducer(s, { t: 'open', item: web('b2', s.current!), focus: false })
  assert.deepEqual(ids(s), ['a', 'b1', 'b2', 'z'])
  assert.equal(s.current, cur)
  assert.equal(s.mru[0], cur)
  assert.ok(s.mru.includes(s.items[1]!.id))
})

test('a foreground link tab also sits after its opener and takes focus', () => {
  let s = stageReducer(stageInit, { t: 'open', item: web('a') })
  s = stageReducer(s, { t: 'open', item: web('z') })
  s = stageReducer(s, { t: 'open', item: web('n', s.items[0]!.id) })
  assert.deepEqual(ids(s), ['a', 'n', 'z'])
  assert.equal(s.current, s.items[1]!.id)
})
