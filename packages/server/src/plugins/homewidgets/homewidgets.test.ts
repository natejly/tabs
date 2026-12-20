import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdits, parseContent } from './model.js'
import { setWidget, widgetsOf } from './store.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import homewidgets from './index.js'

const content = { title: 'Tonight', elements: [{ type: 'list', toggleable: true, items: [{ text: 'milk' }, { text: 'eggs', done: true }] }, { type: 'counter', label: 'cups', value: 2 }, { type: 'row', items: [{ type: 'button', label: 'Go', action: { type: 'url', url: 'https://example.com' } }] }] }

test('parseContent validates the vocabulary', () => {
  assert.equal(parseContent(content).elements.length, 3)
  assert.throws(() => parseContent({ title: 'x', elements: [] }), /1-12/)
  assert.throws(() => parseContent({ title: 'x', elements: [{ type: 'button', label: 'a', action: { type: 'url', url: 'http://x.com' } }] }), /https/)
  assert.throws(() => parseContent({ title: 'x', elements: [{ type: 'gauge', label: 'a', value: 2 }] }), /0 to 1/)
})

test('phone taps apply only to elements the agent has not moved or renamed', () => {
  const els = parseContent(content).elements
  const r = applyEdits(els, { items: [{ element: 0, item: 0, text: 'milk', done: true }, { element: 0, item: 1, text: 'renamed', done: false }], counters: [{ element: 1, label: 'cups', value: 3 }, { element: 1, label: 'old', value: 9 }] })
  assert.equal(r.applied, 2)
  assert.deepEqual((r.elements[0] as { items: { done?: boolean }[] }).items.map((i) => i.done), [true, true])
  assert.equal((r.elements[1] as { value: number }).value, 3)
})

test('set creates, replaces by id, and keeps other Bots out', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [homewidgets])
  try {
    const a = setWidget(ctx, 'bot1', 's1', { content })
    assert.equal(a.created, true)
    const b = setWidget(ctx, 'bot1', 's1', { id: a.w.id, content: { ...content, title: 'New' } })
    assert.equal(b.created, false); assert.ok(b.w.updatedAt > a.w.updatedAt)
    assert.throws(() => setWidget(ctx, 'bot2', 's2', { id: a.w.id, content }), /another Bot/)
    assert.equal(widgetsOf(ctx).list().length, 1)
  } finally { cleanup() }
})
