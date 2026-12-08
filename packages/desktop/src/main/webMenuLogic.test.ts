import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDevToolsKey, webMenuItems, type MenuParams } from './webMenuLogic'

const labels = (p: MenuParams, o: Partial<{ bot: boolean; canGoBack: boolean; canGoForward: boolean }> = {}) =>
  webMenuItems(p, { bot: false, canGoBack: false, canGoForward: false, ...o }).map((i) => (i.separator ? '|' : i.label))

test('blank page: navigation, print, inspect', () => {
  assert.deepEqual(labels({}), ['Back', 'Forward', 'Reload', '|', 'Print…', '|', 'Inspect'])
  const m = webMenuItems({}, { bot: false, canGoBack: true, canGoForward: false })
  assert.equal(m[0]!.enabled, true); assert.equal(m[1]!.enabled, false)
})
test('link, image and selection groups; page group drops out', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.test/' }), ['Open link in new tab', 'Copy link address', '|', 'Inspect'])
  assert.deepEqual(labels({ mediaType: 'image', srcURL: 'https://a.test/i.png' }), ['Open image in new tab', 'Copy image', 'Copy image address', '|', 'Inspect'])
  assert.deepEqual(labels({ linkURL: 'https://a.test/', mediaType: 'image', srcURL: 'https://a.test/i.png', selectionText: 'hi' }).filter((l) => l === '|').length, 3)
  assert.deepEqual(labels({ selectionText: 'x'.repeat(40) }), ['Copy', 'Search the web for “' + 'x'.repeat(30) + '…”', '|', 'Inspect'])
})
test('a link to a non-web scheme has no open-in-tab; data: images likewise', () => {
  assert.deepEqual(labels({ linkURL: 'mailto:a@b.c' }), ['Copy link address', '|', 'Inspect'])
  assert.deepEqual(labels({ mediaType: 'image', srcURL: 'data:image/png;base64,AA' }), ['Copy image', 'Copy image address', '|', 'Inspect'])
})
test('a Bot tab never opens tabs or searches', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.test/', selectionText: 'hi' }, { bot: true }), ['Copy link address', '|', 'Copy', '|', 'Inspect'])
})
test('editable: spelling, then edit items enabled by editFlags', () => {
  const m = webMenuItems({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'tea'], editFlags: { canCut: true, canPaste: true, canSelectAll: true } }, { bot: false, canGoBack: false, canGoForward: false })
  assert.deepEqual(m.slice(0, 2).map((i) => i.id), ['spell:0', 'spell:1'])
  const on = (id: string) => m.find((i) => i.id === id)!.enabled
  assert.equal(on('cut'), true); assert.equal(on('copy'), false); assert.equal(on('undo'), false); assert.equal(on('paste-plain'), true)
  assert.equal(m.at(-1)!.id, 'inspect')
  assert.ok(labels({ isEditable: true, misspelledWord: 'zzq', dictionarySuggestions: [] }).includes('No spelling suggestions'))
  assert.ok(!labels({ isEditable: true, selectionText: 'hi' }).slice(0, 2).includes('Back'))
})
test('devtools shortcut', () => {
  const k = { type: 'keyDown', code: 'KeyI', meta: false, control: false, alt: false, shift: false }
  assert.equal(isDevToolsKey({ ...k, meta: true, alt: true }, true), true)
  assert.equal(isDevToolsKey({ ...k, meta: true }, true), false)
  assert.equal(isDevToolsKey({ ...k, control: true, shift: true }, false), true)
  assert.equal(isDevToolsKey({ ...k, type: 'keyUp', control: true, shift: true }, false), false)
})
