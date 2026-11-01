import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Entry } from '@boathouse/protocol'
import { api } from '../renderer/src/api'
import { DocCard } from '../renderer/src/components/entries/DocCard'
import { FileThumb, thumbUrl } from '../renderer/src/components/FileThumb'
import { foldCards, isDocCard } from '../renderer/src/lib/artifactCards'
import { docCard } from '../renderer/src/lib/thumb'
import { kindOfName } from '../renderer/src/lib/uploads'

const card = (type: string, name: string) => docCard(type, name, kindOfName(name))

test('docCard: label, icon and thumb flag per type', () => {
  assert.deepEqual(card('file', 'a.pdf'), { label: 'PDF', icon: 'file', thumb: true })
  assert.deepEqual(card('file', 'deck.pptx'), { label: 'Slides', icon: 'slides', thumb: true })
  assert.deepEqual(card('file', 'a.docx'), { label: 'DOCX', icon: 'file', thumb: true })
  assert.deepEqual(card('file', 'n.md'), { label: 'MD', icon: 'file', thumb: true })
  assert.deepEqual(card('file', 'b.xlsx'), { label: 'XLSX', icon: 'sheet', thumb: true })
  assert.deepEqual(card('file', 'b.csv'), { label: 'CSV', icon: 'sheet', thumb: true })
  assert.deepEqual(card('doc', 'Plan'), { label: 'Doc', icon: 'file', thumb: true })
  assert.deepEqual(card('file', 'blob.xyz'), { label: 'XYZ', icon: 'file', thumb: false })
  assert.deepEqual(card('file', 'README'), { label: 'File', icon: 'file', thumb: false })
})

test('placeholder: no id shows the icon, pending fetch shows the skeleton', () => {
  assert.match(renderToStaticMarkup(createElement(FileThumb, { large: true, title: 'x.xyz', kind: 'other' })), /file-thumb-icon/)
  assert.match(renderToStaticMarkup(createElement(FileThumb, { large: true, title: 'x.pdf', kind: 'pdf', id: 'never-cached' })), /skeleton/)
})

test('failed fetch caches null so the icon stays', async () => {
  const orig = api.thumb
  api.thumb = (async () => { throw new Error('404') }) as typeof api.thumb
  try { assert.equal(await thumbUrl('file', 'fail1', 1), null) } finally { api.thumb = orig }
  assert.match(renderToStaticMarkup(createElement(FileThumb, { large: true, title: 'x.pdf', kind: 'pdf', id: 'fail1', version: 1 })), /file-thumb-icon/)
})

test('cache reuse: two cards of one type:id:version fetch once', async () => {
  const orig = api.thumb
  let calls = 0
  api.thumb = (async () => { calls++; return new Blob(['x']) }) as typeof api.thumb
  try {
    const [a, b] = await Promise.all([thumbUrl('file', 'same', 2), thumbUrl('file', 'same', 2)])
    assert.equal(a, b)
    await thumbUrl('file', 'same', 2)
    assert.equal(calls, 1)
    await thumbUrl('file', 'same', 3)
    assert.equal(calls, 2)
  } finally { api.thumb = orig }
})

test('DocCard: open button, actions slot, deleted state', () => {
  const T = createElement('i', { className: 'T' })
  const html = renderToStaticMarkup(createElement(DocCard, { name: 'Plan.pdf', label: 'PDF', icon: 'file', thumb: T, onOpen: () => {}, actions: createElement('span', null, 'History', createElement('button', { 'aria-label': 'More for Plan.pdf' })) }))
  assert.match(html, /<button[^>]*class="doc-card-open"[^>]*aria-label="Open Plan\.pdf"/)
  assert.match(html, /History/)
  assert.match(html, /More for Plan\.pdf/)
  assert.match(html, /class="T"/)
  const gone = renderToStaticMarkup(createElement(DocCard, { name: 'Plan.pdf', label: 'PDF', icon: 'file', thumb: T, gone: true, onOpen: () => {} }))
  assert.match(gone, /disabled/)
  assert.match(gone, /Deleted/)
  assert.doesNotMatch(gone, /class="T"|doc-card-actions/)
})

test('foldCards: runs of 2+ share a row, singles and others pass through', () => {
  const art = (type: string) => ({ body: { kind: 'artifact', type } }) as unknown as Entry
  assert.deepEqual(['file', 'doc', 'canvas', 'ui'].map((t) => isDocCard(art(t))), [true, true, false, false])
  assert.deepEqual(foldCards(['a', 'b', 'c', 'd', 'e'], [true, true, false, true, false], (k, kids) => [k, ...kids]), [['cards-0', 'a', 'b'], 'c', 'd', 'e'])
})
