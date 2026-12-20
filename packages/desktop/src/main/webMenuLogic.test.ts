import assert from 'node:assert/strict'
import { test } from 'node:test'
import { devKeyAction, isDevToolsKey, webMenuItems, type MenuParams } from './webMenuLogic'

const labels = (p: MenuParams, o: Partial<{ bot: boolean; canGoBack: boolean; canGoForward: boolean }> = {}) =>
  webMenuItems(p, { bot: false, canGoBack: false, canGoForward: false, ...o }).map((i) => (i.separator ? '|' : i.label))

test('blank page: navigation, print, inspect', () => {
  assert.deepEqual(labels({}), ['Back', 'Forward', 'Reload', '|', 'Save page as…', 'Print…', '|', 'Inspect'])
  const m = webMenuItems({}, { bot: false, canGoBack: true, canGoForward: false })
  assert.equal(m[0]!.enabled, true); assert.equal(m[1]!.enabled, false)
})
test('link, image and selection groups; page group drops out', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.test/' }), ['Open link in new tab', 'Save link as…', 'Copy link address', '|', 'Inspect'])
  assert.deepEqual(labels({ mediaType: 'image', srcURL: 'https://a.test/i.png' }), ['Open image in new tab', 'Save image as…', 'Copy image', 'Copy image address', '|', 'Inspect'])
  assert.deepEqual(labels({ linkURL: 'https://a.test/', mediaType: 'image', srcURL: 'https://a.test/i.png', selectionText: 'hi' }).filter((l) => l === '|').length, 3)
  assert.deepEqual(labels({ selectionText: 'x'.repeat(40) }), ['Copy', 'Search the web for “' + 'x'.repeat(30) + '…”', 'Print…', '|', 'Inspect'])
})
test('a link to a non-web scheme has no open-in-tab; data: images likewise', () => {
  assert.deepEqual(labels({ linkURL: 'mailto:a@b.c' }), ['Copy link address', '|', 'Inspect'])
  assert.deepEqual(labels({ mediaType: 'image', srcURL: 'data:image/png;base64,AA' }), ['Copy image', 'Copy image address', '|', 'Inspect'])
})
test('a Bot tab never opens tabs or searches', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.test/', selectionText: 'hi' }, { bot: true }), ['Copy link address', '|', 'Copy', 'Print…', '|', 'Inspect'])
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
test('P36 groups: save, media, go to URL, add to dictionary, save page', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.test/' }).slice(0, 3), ['Open link in new tab', 'Save link as…', 'Copy link address'])
  assert.deepEqual(labels({}, {}).includes('Save page as…'), true)
  assert.deepEqual(labels({ mediaType: 'video', srcURL: 'https://a.test/v.mp4', mediaFlags: { canToggleControls: true } }), ['Loop', 'Show controls', 'Save video as…', 'Copy video address', 'Open video in new tab', '|', 'Inspect'])
  assert.deepEqual(labels({ selectionText: 'https://a.test/x' }).filter((l) => l?.startsWith('Go to')), ['Go to https://a.test/x'])
  assert.deepEqual(labels({ selectionText: 'two words' }).filter((l) => l?.startsWith('Go to')), [])
  assert.equal(webMenuItems({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: [] }, { bot: false, canGoBack: false, canGoForward: false }).some((i) => i.id === 'add-dict'), true)
  assert.deepEqual(labels({ linkURL: 'https://a.test/' }, { bot: true }), ['Copy link address', '|', 'Inspect'])
})

test('devKeyAction maps F12, console and view-source chords', () => {
  const k = { type: 'keyDown', code: '', meta: false, control: false, alt: false, shift: false }
  assert.equal(devKeyAction({ ...k, code: 'F12' }, true), 'toggle')
  assert.equal(devKeyAction({ ...k, code: 'KeyJ', meta: true, alt: true }, true), 'console')
  assert.equal(devKeyAction({ ...k, code: 'KeyU', meta: true, alt: true }, true), 'source')
  assert.equal(devKeyAction({ ...k, code: 'KeyU', control: true }, false), 'source')
  assert.equal(devKeyAction({ ...k, code: 'KeyJ', control: true, shift: true }, false), 'console')
  assert.equal(devKeyAction({ ...k, code: 'KeyU', meta: true }, true), null)
})
