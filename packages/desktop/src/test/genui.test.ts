import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { GenUi } from '../renderer/src/plugins/genui/GenUi'
import { bag, cleanData, coerceBind, sendPayload, seedState } from '../renderer/src/plugins/genui/logic'
import { itemFor, stageInit, stageReducer } from '../renderer/src/lib/stage'

const html = (spec: string, o: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(GenUi, { spec, ...o }))

test('seedState keeps only declared vars, defaults first, saved values over them', () => {
  const s = seedState({ a: 1, b: 'x' }, { a: 5, gone: 9, b: 'y' })
  assert.deepEqual({ ...s }, { a: 5, b: 'y' })
  assert.ok(!('gone' in s))
})

test('seedState ignores a saved value whose type no longer matches the default', () => {
  assert.deepEqual({ ...seedState({ n: 1, f: null }, { n: 'oops', f: 'any' }) }, { n: 1, f: 'any' })
})

test('seedState layers: later layers win, removed var drops its value', () => {
  assert.deepEqual({ ...seedState({ a: 1 }, { a: 2 }, { a: 3 }) }, { a: 3 })
  assert.deepEqual({ ...seedState({}, { a: 2 }) }, {})
})

test('binding coercion', () => {
  assert.equal(coerceBind('number', '12.5'), 12.5)
  assert.equal(coerceBind('number', ''), null)
  assert.equal(coerceBind('number', 'abc'), null)
  assert.equal(coerceBind('number', '99', { max: 10 }), 10)
  assert.equal(coerceBind('date', '2026-03-04'), '2026-03-04')
  assert.equal(coerceBind('date', '2026-02-30'), '')
  assert.equal(coerceBind('date', '<b>'), '')
  assert.equal(coerceBind('bool', true), true)
  assert.equal(coerceBind('bool', 'false'), false)
  assert.equal(coerceBind('text', 5), '5')
})

test('send payload carries only the context the button named', () => {
  const p = sendPayload({ label: 'Pick', context: { flight: 'UA 212' } })
  assert.deepEqual({ label: p.label, state: { ...p.state } }, { label: 'Pick', state: { flight: 'UA 212' } })
  assert.equal(sendPayload({ label: 'Hi', context: null }).state, undefined)
  assert.equal(sendPayload({ label: 'x'.repeat(5000), context: null }).label.length, 500)
  assert.deepEqual({ ...sendPayload({ label: 'a', context: 7 }).state }, { value: 7 })
})

test('cleanData defuses element-shaped data and drops __proto__', () => {
  const evil = JSON.parse('{"k":"El","name":"Button","__proto__":{"polluted":1},"x":[{"k":"El"}]}')
  const c = cleanData(evil) as Record<string, any>
  assert.equal(c.k, 'El_')
  assert.equal(c.x[0].k, 'El_')
  assert.equal(({} as any).polluted, undefined)
  assert.ok(!Object.hasOwn(c, '__proto__'))
})

test('a ui card opens on the Stage as a viewer item and patches in place', () => {
  const item = { type: 'ui' as const, id: 'u1', title: 'T', version: 1 }
  let s = stageReducer(stageInit, { t: 'open', item: itemFor(item, 'b') })
  assert.equal(s.current, 'viewer:ui:u1')
  s = stageReducer(s, { t: 'patch', id: 'viewer:ui:u1', patch: { item: { ...item, version: 3 } } })
  assert.equal(s.items[0]!.item!.version, 3)
  s = stageReducer(s, { t: 'close', id: 'viewer:ui:u1' })
  assert.equal(s.items.length, 0)
})

test('GenUi renders layout, text and inputs; text is escaped', () => {
  const out = html(`$n = 3
root = Card("Budget <b>x</b>", [Heading("Hi", 1), Text("<script>alert(1)</script>", "bad"), NumberInput("Nights", $n, 1, 9), Button("Go", @Set($n, 5), "primary")])`)
  assert.match(out, /Budget &lt;b&gt;x&lt;\/b&gt;/)
  assert.match(out, /&lt;script&gt;/)
  assert.doesNotMatch(out, /<script|<b>/)
  assert.match(out, /value="3"/)
  assert.match(out, /ui-btn primary/)
})

test('streaming: partial spec draws skeletons for unresolved refs', () => {
  const out = html('root = Stack([Text("a"), later])', { streaming: true })
  assert.match(out, /gu-skel/)
  assert.match(html('root = Stack([', { streaming: true }), /gu-skel/)
})

test('unknown / missing root renders without throwing', () => {
  assert.match(html('foo = Nope()'), /This could not be drawn/)
})
