import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractOutline, OUTLINE_MIN } from '../renderer/src/lib/outline'
import { fileViewerKind, headerPlan, showVersionChip, type ViewerKind, fileStamp } from '../renderer/src/lib/viewerHeader'

test('View/Edit toggle only for editable kinds; canvas has none', () => {
  const on: ViewerKind[] = ['md', 'code', 'html']
  const off: ViewerKind[] = ['canvas', 'doc', 'ui', 'pdf', 'image', 'sheet', 'slides', 'docx', 'file']
  for (const k of on) assert.equal(headerPlan(k, false).toggle, true, k)
  for (const k of off) assert.equal(headerPlan(k, false).toggle, false, k)
})

test('autosave state only while editing markdown or code; pager only for pdf', () => {
  assert.equal(headerPlan('md', false).autosave, false)
  assert.equal(headerPlan('md', true).autosave, true)
  assert.equal(headerPlan('code', true).autosave, true)
  assert.equal(headerPlan('image', true).autosave, false)
  assert.equal(headerPlan('pdf', false).pager, true)
  assert.equal(headerPlan('md', false).pager, false)
})

test('version chip hides at one version or unknown', () => {
  assert.equal(showVersionChip(undefined), false)
  assert.equal(showVersionChip(0), false)
  assert.equal(showVersionChip(1), false)
  assert.equal(showVersionChip(2), true)
})

test('file kind: md and html win, other has no preview, binary keep their own viewer', () => {
  assert.equal(fileViewerKind({ kind: 'txt', name: 'a.md' }, 'text', true, false), 'md')
  assert.equal(fileViewerKind({ kind: 'txt', name: 'a.html' }, 'text', false, true), 'html')
  assert.equal(fileViewerKind({ kind: 'other', name: 'a.zip' }, 'text', false, false), 'file')
  assert.equal(fileViewerKind({ kind: 'json', name: 'a.json' }, 'text', false, false), 'code')
  assert.equal(fileViewerKind({ kind: 'pdf', name: 'a.pdf' }, 'pdf', false, false), 'pdf')
})

test('outline: headings with levels, skips fenced code, strips inline marks', () => {
  const md = '# Offsite plan\n\ntext\n\n## Venue *shortlist*\n```\n# not a heading\n```\n### [Agenda](http://x) ###\n#nospace\n    # indented code\n## `Open` questions'
  assert.deepEqual(extractOutline(md).map((h) => [h.level, h.text, h.line]), [[1, 'Offsite plan', 1], [2, 'Venue shortlist', 5], [3, 'Agenda', 9], [2, 'Open questions', 12]])
  assert.equal(OUTLINE_MIN, 4)
})

test('a rewrite changes the viewer stamp even though the blob address stays', () => {
  const a = { version: 3, updatedAt: 1_766_000_000_000 }
  assert.notEqual(fileStamp(a), fileStamp({ ...a, version: 4 }))
  assert.notEqual(fileStamp(a), fileStamp({ ...a, updatedAt: 1_766_000_000_001 }))
  assert.equal(fileStamp(a), fileStamp({ ...a }))
  assert.equal(fileStamp(undefined), '0:')
})
