import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EntryBody, Presentation } from '@grokbot/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApprovalCardView } from '../renderer/src/components/entries/ApprovalCard'
import { asPresentation, presentationLine } from '../renderer/src/lib/presentation'

type A = Extract<EntryBody, { kind: 'approval' }>
const mk = (p?: Presentation, extra: Partial<A> = {}): A => ({ kind: 'approval', approvalId: 'a', toolUseId: 't', surface: 'writes', title: 'Server title', summary: 'Old summary', detail: '{"raw":"json"}', status: 'pending', ...(p ? { presentation: p } : {}), ...extra })
const html = (a: A, tweaker = false) => renderToStaticMarkup(createElement(ApprovalCardView, { approval: a, tweaker }))

const P: Presentation = { title: 'Archive 2 emails', summary: 'Moves them out of the inbox.', items: [{ icon: 'mail', primary: 'Hello there', secondary: 'a@b.example', meta: 'Oct 3' }, { icon: 'weird', primary: 'Second' }] }

test('renders title, summary, items with secondary and meta, and the actions', () => {
  const h = html(mk(P))
  for (const t of ['Archive 2 emails', 'Moves them out', 'Hello there', 'a@b.example', 'Oct 3', 'Second', 'Approve', 'Deny', 'Always allow']) assert.ok(h.includes(t), t)
  assert.ok(!h.includes('Server title'))
})

test('raw JSON is hidden outside Tweaker mode and collapsed inside it', () => {
  assert.ok(!html(mk(P)).includes('raw'))
  const t = html(mk(P), true)
  assert.ok(t.includes('Technical details') && t.includes('&quot;raw&quot;'))
  assert.ok(!/<details[^>]* open/.test(t))
})

test('markup in a subject renders as literal text', () => {
  const h = html(mk({ title: 'T', items: [{ icon: 'mail', primary: '<b>x</b><img src=x onerror=alert(1)>' }], fields: [{ label: 'Command', value: '<script>x</script>' }] }))
  assert.ok(h.includes('&lt;b&gt;x&lt;/b&gt;&lt;img'))
  assert.ok(!h.includes('<b>x') && !h.includes('<img') && !h.includes('<script'))
})

test('warning shows; Details field sits in a closed disclosure; Command and Change are blocks', () => {
  const h = html(mk({ title: 'T', warning: 'Came from the web', fields: [{ label: 'Command', value: 'ls\nrm x' }, { label: 'Change', value: '+new\n-old' }, { label: 'Details', value: 'deep info' }] }))
  assert.ok(h.includes('pres-warning') && h.includes('Came from the web'))
  assert.ok(/<details class="pres-details"><summary>Details<\/summary>.*deep info/.test(h))
  assert.ok(h.includes('pres-line add') && h.includes('pres-line del'))
  assert.ok(h.includes('pres-block'))
})

test('long lists and values offer show more', () => {
  const items = Array.from({ length: 8 }, (_, i) => ({ icon: 'file', primary: `f${i}` }))
  const h = html(mk({ title: 'T', items, fields: [{ label: 'Command', value: Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n') }] }))
  assert.ok(h.includes('f4') && !h.includes('f5') && h.includes('Show all 8'))
  assert.ok(h.includes('Show 4 more lines') && !h.includes('l11'))
})

test('no presentation falls back to the old card', () => {
  const h = html(mk(undefined, { detail: 'cmd: ls' }))
  assert.ok(h.includes('Server title') && h.includes('cmd: ls') && !h.includes('Technical details'))
  assert.ok(html(mk(undefined, { detail: '' })).includes('Old summary'))
})

test('audit helpers: one-liner and shape check', () => {
  assert.equal(presentationLine(P), 'Archive 2 emails: Hello there · a@b.example (+1 more)')
  assert.equal(presentationLine({ title: 'Only' }), 'Only')
  assert.equal(asPresentation({ nope: 1 }), undefined)
  assert.equal(asPresentation(P), P)
})
