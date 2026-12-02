import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button } from '../renderer/src/ui/Button'
import { CanvasCard } from '../renderer/src/plugins/canvas/CanvasCard'
import { itemFor, stageInit, stageReducer } from '../renderer/src/lib/stage'

const item = { type: 'canvas' as const, id: 'c1', title: 'Budget', version: 3 }

test('canvas card renders inline in the chat: title, version, sandboxed frame', () => {
  const html = renderToStaticMarkup(createElement(CanvasCard, { ...item, onOpen: () => {} }))
  assert.match(html, /Budget/)
  assert.match(html, /v3/)
  assert.match(html, /<iframe[^>]*sandbox="allow-scripts allow-downloads"[^>]*src="canvas:\/\/c\/c1\/3"/)
})

test('canvas card without a version has no frame', () => {
  assert.doesNotMatch(renderToStaticMarkup(createElement(CanvasCard, { id: 'c1', title: 'x', onOpen: () => {} })), /iframe/)
})

test('the card button opens the canvas in the side panel', () => {
  let opened = 0
  const tree = CanvasCard({ ...item, onOpen: () => { opened++ } }) as ReactElement
  const head = (tree.props.children as ReactElement[])[0]!
  const btn = (head.props.children as unknown[]).find((c) => (c as ReactElement)?.type === Button) as ReactElement<{ onClick(): void; 'aria-label': string }>
  assert.equal(btn.props['aria-label'], 'Open in new tab')
  btn.props.onClick()
  assert.equal(opened, 1)
  const s = stageReducer(stageInit, { t: 'open', item: itemFor(item, 'b') })
  assert.equal(s.current, 'canvas:canvas:c1')
  assert.deepEqual(s.items[0]!.item, item)
})
