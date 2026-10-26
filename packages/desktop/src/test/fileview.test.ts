import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FileToolbar } from '../renderer/src/components/viewers/DocCanvasView'
import { FileBody } from '../renderer/src/components/viewers/FileBody'
import { CHUNK_PX, mdChunks, pushedFor, visibleRange } from '../renderer/src/lib/fileview'

const big = (markdown: boolean) => {
  const line = 'word '.repeat(20)
  return Array.from({ length: 50_000 }, (_, i) => (markdown && i % 40 === 0 ? `## Section ${i}` : `${line}${i}`)).join('\n')
}

test('file toolbar keeps version and History; title is a toggle button', () => {
  const html = renderToStaticMarkup(createElement(FileToolbar, {
    title: 'a.md', version: 1, history: false, collapsed: false, onToggle() {}, onHistory() {},
  }))
  assert.match(html, /History/)
  assert.match(html, /v1/)
  assert.match(html, /viewer-title/)
  assert.doesNotMatch(html, />Edit</)
  assert.doesNotMatch(html, />Close</)
  assert.doesNotMatch(html, />File</)
  assert.doesNotMatch(html, /Reload/)
  assert.doesNotMatch(html, /Copy/)
})

test('chunks cover the text, and a fence is not split', () => {
  assert.equal(mdChunks('a\nb\nc\n', 2).join(''), 'a\nb\nc\n')
  const fenced = 'para\n```\ncode\nstill\n```\nafter'
  assert.equal(mdChunks(fenced, 2).join(''), fenced)
  assert.ok(mdChunks(fenced, 2).some((c) => c.includes('code\nstill')))
})

test('a ~5MB / 50k-line markdown file renders a window', () => {
  const text = big(true)
  assert.ok(text.length >= 5_000_000)
  assert.equal(text.split('\n').length, 50_000)
  const chunks = mdChunks(text)
  assert.ok(chunks.length > 100)
  assert.equal(chunks.join(''), text)
  const win = visibleRange(0, 640, chunks.length)
  assert.ok(win.to - win.from <= 4)
  const html = renderToStaticMarkup(createElement(FileBody, { text, markdown: true }))
  assert.ok(html.length < 200_000)
  assert.match(html, /Section 0/)
  assert.doesNotMatch(html, /Section 40000/)
})

test('a ~5MB / 50k-line text file renders a window', () => {
  const text = big(false)
  assert.ok(text.length >= 5_000_000)
  const html = renderToStaticMarkup(createElement(FileBody, { text, markdown: false }))
  assert.ok(html.length < 200_000)
  assert.match(html, /word word/)
  assert.doesNotMatch(html, /49999/)
  const mid = visibleRange(20 * CHUNK_PX, 700, mdChunks(text).length)
  assert.ok(mid.from > 10)
  assert.ok(mid.to - mid.from <= 5)
})

test('pushedFor: only a newer update of this item refetches', () => {
  assert.equal(pushedFor({ type: 'updated', id: 'a', version: 3 }, 'a', 2), true)
  assert.equal(pushedFor({ type: 'updated', id: 'a', version: 3 }, 'a', 3), false) // our own save echoing back
  assert.equal(pushedFor({ type: 'updated', id: 'b', version: 3 }, 'a', 2), false)
  assert.equal(pushedFor({ type: 'deleted', id: 'a' }, 'a', 2), false)
})
