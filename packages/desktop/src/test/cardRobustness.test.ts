import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EntryBody } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApprovalCardView } from '../renderer/src/components/entries/ApprovalCardView'
import { autoCanvasHeight, AUTO_MIN_H } from '../renderer/src/lib/embedSize'

type A = Extract<EntryBody, { kind: 'approval' }>
const ap: A = { kind: 'approval', approvalId: 'a', toolUseId: 't', surface: 'writes', title: 'T', summary: 'Write a file', detail: '{"path":"x.txt"}', status: 'pending' }
const html = (a: A, dev = false) => renderToStaticMarkup(createElement(ApprovalCardView, { approval: a, dev }))

test('no presentation: summary visible, raw detail collapsed behind Technical details, buttons intact', () => {
  for (const dev of [false, true]) {
    const h = html(ap, dev)
    assert.ok(h.includes('Write a file') && h.includes('Technical details') && h.includes('&quot;path&quot;'))
    assert.ok(!/<details[^>]* open/.test(h))
    assert.ok(h.includes('Approve') && h.includes('Not now'))
  }
})

test('canvas height follows content between the floor and the 70% cap', () => {
  assert.equal(autoCanvasHeight(10, 1000), AUTO_MIN_H)
  assert.equal(autoCanvasHeight(300.2, 1000), 301)
  assert.equal(autoCanvasHeight(5000, 1000), 700)
})
