import assert from 'node:assert/strict'
import { test } from 'node:test'
import { folderNameError, hideEmptyRuns, FOLDER_NAME_MAX, libraryRows, untitledNote } from '../renderer/src/lib/library'

const doc = (id: string, title: string, createdAt: number) => ({ id, title, format: 'markdown', updatedAt: createdAt }) as never
const cv = (id: string, title: string, updatedAt: number, agentId = 'a1') => ({ id, title, updatedAt, agentId, version: 1, createdAt: 0 }) as never
const all = { kind: 'all' as const }
const docs = [doc('d1', 'Notes', 20)]
const cvs = [cv('c1', 'spending chart', 30), cv('c2', 'Other', 10, 'a2')]

test('sorted by updatedAt desc across kinds', () => {
  assert.deepEqual(libraryRows(docs, cvs, all).map((r) => r.id), ['c1', 'd1', 'c2'])
})
test('kind canvas drops docs', () => {
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'canvas' }).map((r) => r.type), ['canvas', 'canvas'])
})
test('q is a case-insensitive title substring', () => {
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', q: 'Chart' }).map((r) => r.id), ['c1'])
})
test('agentId keeps only that Bot canvases', () => {
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', agentId: 'a2' }).map((r) => r.id), ['c2'])
})
test('empty input', () => assert.deepEqual(libraryRows([], [], all), []))

const fl = (id: string, name: string, updatedAt: number, agentId = 'a1') => ({ id, name, updatedAt, agentId, version: 2, createdAt: 0 }) as never
const fls = [fl('f1', 'brief.md', 25), fl('f2', 'data.csv', 5, 'a2')]
test('files merge in as kind "file", filterable by Bot', () => {
  assert.deepEqual(libraryRows(docs, cvs, all, fls).map((r) => r.id), ['c1', 'f1', 'd1', 'c2', 'f2'])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'file' }, fls).map((r) => [r.type, r.title]), [['file', 'brief.md'], ['file', 'data.csv']])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', agentId: 'a2' }, fls).map((r) => r.id), ['c2', 'f2'])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'canvas' }, fls).map((r) => r.type), ['canvas', 'canvas'])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', q: 'BRIEF' }, fls).map((r) => r.id), ['f1'])
})

import { badgeOf, baseName, deletable, panelItemOf, sourceLine } from '../renderer/src/lib/library'
const item = (o: object) => ({ id: 'x', pluginId: 'files', kind: 'file', title: 'a.md', createdAt: 0, updatedAt: 0, author: 'bot', ...o }) as never
test('library items: side-panel items open in the panel and can be deleted; Google files open outside and cannot', () => {
  const f = item({ agentId: 'a1', open: { type: 'file', id: 'f1', version: 3, fileKind: 'pdf' } })
  assert.deepEqual(panelItemOf(f), { type: 'file', id: 'f1', title: 'a.md', version: 3, kind: 'pdf' })
  assert.equal(deletable(f), true)
  const g = item({ kind: 'google', external: { url: 'https://docs.google.com/document/d/1/edit', provider: 'google' } })
  assert.equal(panelItemOf(g), undefined)
  assert.equal(deletable(g), false)
})

const it = (id: string, type: 'canvas' | 'doc' | 'file', updatedAt: number) => ({ id, pluginId: 'p', kind: type, title: id, createdAt: 0, updatedAt, author: 'bot', open: { type, id, version: 2 } }) as never
test('a canvas card opens like a row: panelItemOf maps it to the canvas viewer item', () => {
  assert.deepEqual(panelItemOf(it('a', 'canvas', 1)), { type: 'canvas', id: 'a', title: 'a', version: 2, kind: undefined })
})
test('badgeOf: extension badge with a per-type tint; extensionless items badge by kind', () => {
  assert.deepEqual(badgeOf({ kind: 'file', title: 'notes/release-notes-v4.md' }), { label: 'MD', tint: 'blue' })
  assert.deepEqual(badgeOf({ kind: 'file', title: 'a.xlsx' }), { label: 'XLSX', tint: 'green' })
  assert.deepEqual(badgeOf({ kind: 'file', title: 'a.weird' }), { label: 'WEIR', tint: 'gray' })
  assert.equal(badgeOf({ kind: 'canvas', title: 'Dash' }).label, 'CANVAS')
  assert.equal(badgeOf({ kind: 'google', title: 'Budget', mime: 'application/vnd.google-apps.spreadsheet' }).label, 'SHEET')
})
test('sourceLine: Bot and folder, Google account, kind fallbacks', () => {
  assert.equal(sourceLine({ kind: 'file', title: 'plans/q4/a.md', author: 'bot' }, 'Atlas'), 'Atlas · plans/q4')
  assert.equal(sourceLine({ kind: 'file', title: 'a.md', author: 'bot' }, 'Atlas'), 'Atlas')
  assert.equal(sourceLine({ kind: 'upload', title: 'a.pdf', author: 'owner' }), 'Uploaded')
  assert.equal(sourceLine({ kind: 'doc', title: 'R', author: 'bot' }), 'Doc')
  assert.equal(sourceLine({ kind: 'google', title: 'S', author: 'bot', external: { url: 'https://x', provider: 'google', account: 'me@x.com' } }), 'Google · me@x.com')
  assert.equal(baseName('a/b/c.md'), 'c.md')
})

test('New note takes the first free "Untitled note" name, case-insensitively', () => {
  assert.equal(untitledNote([]), 'Untitled note.md')
  assert.equal(untitledNote(['untitled note.md']), 'Untitled note 2.md')
  assert.equal(untitledNote(['Untitled note.md', 'Untitled note 2.md']), 'Untitled note 3.md')
  assert.equal(untitledNote(['docs/Untitled note.md'], 'docs'), 'docs/Untitled note 2.md')
})
test('hideEmptyRuns drops empty runs/ job folders and an emptied runs, keeps the rest', () => {
  const f = ['runs', 'runs/run-a', 'runs/run-b', 'notes', 'Runs/x']
  assert.deepEqual(hideEmptyRuns(f, ['runs/run-b/o.csv']), ['runs', 'runs/run-b', 'notes'])
  assert.deepEqual(hideEmptyRuns(f, []), ['notes'])
  assert.deepEqual(hideEmptyRuns(['runsheet', 'a/runs'], []), ['runsheet', 'a/runs'])
})

test('folder names: a/b nests, each part checked; no empty, dot, leading slash or backslash; 100 characters per part', () => {
  assert.equal(folderNameError('Projects'), null)
  assert.equal(folderNameError('   '), null)
  assert.equal(folderNameError('a/b'), null)
  assert.equal(folderNameError('a..b/c'), null)
  assert.match(folderNameError('/a')!, /start with a slash/)
  assert.match(folderNameError('a//b')!, /empty/)
  assert.match(folderNameError('a/')!, /empty/)
  assert.match(folderNameError('a/./b')!, /"\." or "\.\."/)
  assert.match(folderNameError('..')!, /"\." or "\.\."/)
  assert.match(folderNameError('a\\b')!, /backslash/)
  assert.equal(folderNameError(`${'x'.repeat(FOLDER_NAME_MAX)}/${'y'.repeat(FOLDER_NAME_MAX)}`), null)
  assert.match(folderNameError(`a/${'x'.repeat(FOLDER_NAME_MAX + 1)}`)!, /100 characters/)
})

test('tabBadge: file tab icon follows the Library tint; pdf has no glyph', async () => {
  const { tabBadge } = await import('../renderer/src/lib/library')
  assert.deepEqual(tabBadge('a/report.PDF'), { tint: 'red', glyph: null, ext: 'pdf' })
  assert.deepEqual(tabBadge('b.xlsx'), { tint: 'green', glyph: 'sheet', ext: 'xlsx' })
  assert.deepEqual(tabBadge('d.docx'), { tint: 'blue', glyph: 'file', ext: 'docx' })
  assert.deepEqual(tabBadge('s.pptx'), { tint: 'orange', glyph: 'slides', ext: 'pptx' })
  assert.deepEqual(tabBadge('p.png'), { tint: 'purple', glyph: 'image', ext: 'png' })
  assert.deepEqual(tabBadge('x.ts'), { tint: 'gray', glyph: 'code', ext: 'ts' })
  assert.deepEqual(tabBadge('README'), { tint: 'gray', glyph: 'file', ext: '' })
})
