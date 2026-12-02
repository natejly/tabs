import assert from 'node:assert/strict'
import { test } from 'node:test'
import { libraryCategory as cat } from './index.js'

const it = (title: string, o: object = {}) => ({ kind: 'file' as const, title, ...o })

test('libraryCategory: extension decides, folders in the title do not matter, case is ignored', () => {
  assert.equal(cat(it('a.PNG')), 'images')
  assert.equal(cat(it('notes/plan.md')), 'documents')
  assert.equal(cat(it('brief.pdf')), 'documents')
  assert.equal(cat(it('slides.pptx')), 'documents')
  assert.equal(cat(it('model.xlsx')), 'spreadsheets')
  assert.equal(cat(it('survey.csv')), 'spreadsheets')
  assert.equal(cat(it('call.m4a')), 'media')
  assert.equal(cat(it('clip.mov')), 'media')
  assert.equal(cat(it('evidence.json')), 'code')
  assert.equal(cat(it('page.html', { kind: 'code' })), 'code')
  assert.equal(cat(it('a.zip')), 'other')
  assert.equal(cat(it('README')), 'other')
})
test('libraryCategory: falls back to media type, then fileKind, then kind', () => {
  assert.equal(cat(it('pic', { mime: 'image/png' })), 'images')
  assert.equal(cat(it('voice', { mime: 'audio/mpeg' })), 'media')
  assert.equal(cat(it('data', { mime: 'text/csv' })), 'spreadsheets')
  assert.equal(cat(it('shot', { open: { type: 'file', id: 'x', fileKind: 'image' } })), 'images')
  assert.equal(cat(it('script', { kind: 'code' })), 'code')
})
test('libraryCategory: canvases, docs and Google items', () => {
  assert.equal(cat({ kind: 'canvas', title: 'Dashboard' }), 'documents')
  assert.equal(cat({ kind: 'doc', title: 'Quarterly report' }), 'documents')
  assert.equal(cat({ kind: 'google', title: 'Spec', mime: 'application/vnd.google-apps.document' }), 'documents')
  assert.equal(cat({ kind: 'google', title: 'Budget', mime: 'application/vnd.google-apps.spreadsheet' }), 'spreadsheets')
  assert.equal(cat({ kind: 'google', title: 'v1.2 plan', mime: 'application/vnd.google-apps.document' }), 'documents') // a dot in a Google title is not an extension
})
