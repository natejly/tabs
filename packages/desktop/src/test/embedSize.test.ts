import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ResizableEmbed } from '../renderer/src/components/ResizableEmbed'
import { clampEmbedSize, clearEmbedSize, defaultEmbedHeight, dragSize, loadEmbedSize, saveEmbedSize } from '../renderer/src/lib/embedSize'

const g = globalThis as { localStorage?: unknown }
afterEach(() => { delete g.localStorage })
const fake = () => { const m = new Map<string, string>(); g.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; return m }

test('default height is 70% of the viewport, clamped 200..1200, 900 when unknown', () => {
  assert.equal(defaultEmbedHeight(1000), 700)
  assert.equal(defaultEmbedHeight(100), 200)
  assert.equal(defaultEmbedHeight(5000), 1200)
  assert.equal(defaultEmbedHeight(), 630)
})

test('clamp: height within min..95% viewport, width within 240..container, full width drops w', () => {
  assert.deepEqual(clampEmbedSize({ h: 50 }, 1000), { h: 200 })
  assert.deepEqual(clampEmbedSize({ h: 5000 }, 1000), { h: 950 })
  assert.deepEqual(clampEmbedSize({ h: 300 }, 100), { h: 200 })
  assert.deepEqual(clampEmbedSize({ h: 300, w: 100 }, 1000, 800), { h: 300, w: 240 })
  assert.deepEqual(clampEmbedSize({ h: 300, w: 800 }, 1000, 800), { h: 300 })
  assert.deepEqual(clampEmbedSize({ h: 300, w: 500 }, 1000, 800), { h: 300, w: 500 })
})

test('dragSize adds the pointer delta and clamps', () => {
  assert.deepEqual(dragSize({ h: 400, w: 600 }, -100, 50, 1000, 600), { h: 450, w: 500 })
  assert.deepEqual(dragSize({ h: 400, w: 600 }, 80, 0, 1000, 600), { h: 400 })
  assert.deepEqual(dragSize({ h: 400, w: 600 }, -900, -900, 1000, 600), { h: 200, w: 240 })
})

test('save/load/clear roundtrip; corrupt or invalid json loads null', () => {
  const m = fake()
  assert.equal(loadEmbedSize('a'), null)
  saveEmbedSize('a', { h: 500, w: 300 })
  assert.deepEqual(loadEmbedSize('a'), { h: 500, w: 300 })
  assert.ok(m.has('boathouse.embedSize.a'))
  clearEmbedSize('a')
  assert.equal(loadEmbedSize('a'), null)
  m.set('boathouse.embedSize.b', '{nope')
  assert.equal(loadEmbedSize('b'), null)
  m.set('boathouse.embedSize.b', '{"h":"x"}')
  assert.equal(loadEmbedSize('b'), null)
})

test('missing localStorage never throws', () => {
  assert.equal(loadEmbedSize('a'), null)
  saveEmbedSize('a', { h: 300 })
  clearEmbedSize('a')
})

test('an embed the user narrowed says so (data-sized), which is what makes its card shrink to it', () => {
  fake()
  const html = (id: string) => renderToStaticMarkup(createElement(ResizableEmbed, { id, children: 'x' }))
  assert.doesNotMatch(html('e1'), /data-sized/)
  saveEmbedSize('e1', { h: 400 }); assert.doesNotMatch(html('e1'), /data-sized/, 'height alone keeps the full width')
  saveEmbedSize('e1', { h: 400, w: 320 }); assert.match(html('e1'), /data-sized="true" style="width:320px"/)
})
