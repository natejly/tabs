import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capPageText, PAGE_SOURCE, PAGE_TEXT_JS, PAGE_TEXT_MAX, pageTextFile } from '../shared/pageText'
import { dropKind } from '../renderer/src/lib/dropPlan'
import { openPages, pageLabel } from '../renderer/src/lib/pageAttach'
import { pageAttachment, pageCharsText, pageContextBlock, type PageContext } from '../renderer/src/lib/pageContext'
import { setWebUrl } from '../renderer/src/lib/webTab'
import { dropRect, dropZoneAt, type DropZone } from '../renderer/src/lib/tiles'
import { wbInit, wbReducer, shownTabs, type OpenTab, type WbAction, type WbState } from '../renderer/src/lib/workbench'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
const run = (acts: WbAction[], s: WbState = wbInit): WbState => acts.reduce(wbReducer, s)

// ---- the page text payload ----
test('page text is capped at 20k characters, tidied, and says it was cut', () => {
  const big = `${'word '.repeat(10_000)}END`
  const r = capPageText(big)
  assert.equal(r.text.length, PAGE_TEXT_MAX)
  assert.equal(r.truncated, true)
  assert.equal(r.chars, PAGE_TEXT_MAX)
  const small = capPageText('a\r\n\r\n\r\n\r\nb\u0000\u0007 \n  c')
  assert.equal(small.text, 'a\n\nb\nc')
  assert.equal(small.truncated, false)
  assert.equal(capPageText('').chars, 0)
})

test('the capture script reads rendered text and the selection only: no cookies, storage or form values', () => {
  assert.match(PAGE_TEXT_JS, /innerText/)
  assert.doesNotMatch(PAGE_TEXT_JS, /cookie|localStorage|sessionStorage|indexedDB|\.value\b|fetch|XMLHttpRequest/i)
})

test('the attachment is marked as untrusted web content and carries no cookie or form field', () => {
  assert.equal(PAGE_SOURCE, 'web') // the label the web tools taint a turn with
  const f = pageTextFile('Quarterly  report', 'https://www.example.com/q3?x=1', 'Revenue was up.')
  assert.match(f.name, /^Page text example\.com\.txt$/)
  assert.match(f.body, /untrusted web content/)
  assert.match(f.body, /Title: Quarterly report\nAddress: https:\/\/www\.example\.com\/q3\?x=1/)
  assert.match(f.body, /Revenue was up\./)
  assert.doesNotMatch(f.body, /cookie|password/i)
  assert.equal(pageTextFile('t', 'not a url', 'x').name, 'Page text.txt')
})

test('the chip sends page text only while "Include page text" is on and text was captured', () => {
  const c: PageContext = { title: 'T', url: 'https://a.com/', text: 'hello', include: true }
  assert.ok(pageAttachment(c))
  assert.ok(pageAttachment({ ...c, include: undefined }), 'on by default')
  assert.equal(pageAttachment({ ...c, include: false }), null)
  assert.equal(pageAttachment({ title: 'T', url: 'https://a.com/' }), null)
  assert.equal(pageCharsText({ ...c, text: 'x'.repeat(12_340) }), '12,340 characters')
  assert.equal(pageCharsText({ ...c, truncated: true }), '5 characters (cut)')
  // the message block names the attachment and never holds the page text itself
  const b = pageContextBlock({ ...c, text: 'SECRET PAGE BODY' })
  assert.match(b, /attachment_read/)
  assert.doesNotMatch(b, /SECRET PAGE BODY/)
  assert.doesNotMatch(pageContextBlock({ ...c, include: false }), /attachment_read/)
})

test('open pages: Browser tabs with an address, and Bot browser tabs; blank tabs and other kinds are left out', () => {
  const st = mem()
  setWebUrl('w1', 'https://www.example.com/a', st)
  const tabs: OpenTab[] = [
    { kind: 'web', ref: 'w1', botId: 'a', title: 'Example A' },
    { kind: 'web', ref: 'w2', botId: 'a', title: 'New tab' }, // no address yet
    { kind: 'thread', ref: 't1', botId: 'a', title: 'Chat' },
    { kind: 'browser', ref: 'b', botId: 'b', title: 'Browser' },
  ]
  const s = run(tabs.map((tab) => ({ t: 'open', tab }) as WbAction))
  const pages = openPages(s, st)
  assert.deepEqual(pages.map((p) => [p.tabId, p.kind, p.host]), [['web:w1', 'web', 'example.com'], ['browser:b', 'browser', '']])
  assert.equal(pageLabel(pages[0]!), 'Example A · example.com')
})

// ---- drop targets ----
test('every kind of tab can be dropped on every pane zone; the target pane keeps its place', () => {
  const kinds = ['thread', 'web', 'browser', 'preview', 'file', 'canvas', 'new']
  const zones: DropZone[] = ['left', 'right', 'top', 'bottom', 'center']
  for (const kind of kinds) for (const zone of zones) {
    const base = run([{ t: 'open', tab: { kind: 'thread', ref: 'host', botId: 'a', title: 'h' } }, { t: 'open', tab: { kind, ref: 'x', botId: 'a', title: 'x' }, focus: false }])
    const s = run([{ t: 'drop', id: `${kind}:x`, target: 'thread:host', zone }], base)
    assert.equal(s.focus, `${kind}:x`, `${kind} ${zone}`)
    assert.deepEqual(shownTabs(s).includes(`${kind}:x`), true, `${kind} ${zone}`)
    if (zone === 'center') assert.deepEqual(shownTabs(s), [`${kind}:x`], `${kind} replaces the pane`)
    else assert.deepEqual(new Set(shownTabs(s)), new Set(['thread:host', `${kind}:x`]), `${kind} ${zone} splits`)
  }
})

test('drop zone math: edges split, the middle third replaces, and the preview covers the half it would take', () => {
  const r = { x: 100, y: 50, w: 600, h: 400 }
  assert.equal(dropZoneAt(110, 250, r), 'left')
  assert.equal(dropZoneAt(690, 250, r), 'right')
  assert.equal(dropZoneAt(400, 60, r), 'top')
  assert.equal(dropZoneAt(400, 440, r), 'bottom')
  assert.equal(dropZoneAt(400, 250, r), 'center')
  assert.deepEqual(dropRect('right', r), { x: 400, y: 50, w: 300, h: 400 })
  assert.deepEqual(dropRect('center', r), r)
})

test('what a drag does: page tabs attach on a chat composer or transcript middle; a narrow window refuses a split with a reason; a rail Bot still opens', () => {
  const base = { fromRail: false, inComposer: false, zone: 'right' as DropZone, narrow: false, empty: false }
  const web = { kind: 'web' }, chat = { kind: 'thread' }
  assert.equal(dropKind({ ...base, dragged: web, host: chat, inComposer: true }), 'attach')
  assert.equal(dropKind({ ...base, dragged: web, host: chat, zone: 'center' }), 'attach')
  assert.equal(dropKind({ ...base, dragged: { kind: 'browser' }, host: chat, zone: 'center' }), 'attach')
  assert.equal(dropKind({ ...base, dragged: web, host: chat, zone: 'left' }), 'tile', 'an edge of a chat still splits')
  assert.equal(dropKind({ ...base, dragged: web, host: { kind: 'file' }, zone: 'center' }), 'tile', 'not a chat: the middle replaces')
  assert.equal(dropKind({ ...base, dragged: { kind: 'file' }, host: chat, zone: 'center' }), 'tile', 'only page tabs attach')
  assert.equal(dropKind({ ...base, dragged: { kind: 'file' }, host: chat, narrow: true }), 'narrow')
  assert.equal(dropKind({ ...base, dragged: web, host: chat, narrow: true, inComposer: true }), 'attach', 'attaching needs no width')
  assert.equal(dropKind({ ...base, fromRail: true, host: chat }), 'tile')
  assert.equal(dropKind({ ...base, fromRail: true, host: chat, narrow: true }), 'open')
  assert.equal(dropKind({ ...base, fromRail: true, empty: true }), 'open')
})
