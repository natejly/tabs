import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { devKeyAction, highlightUrl, isDevToolsKey, isPrintKey, mailOf, safeDecode, webMenuItems, type MenuParams } from './webMenuLogic'

const labels = (p: MenuParams, o: Partial<{ bot: boolean; canGoBack: boolean; canGoForward: boolean }> = {}) =>
  webMenuItems(p, { bot: false, canGoBack: false, canGoForward: false, ...o }).map((i) => (i.separator ? '|' : i.label))

test('blank page: navigation, print, inspect', () => {
  assert.deepEqual(labels({}), ['Back', 'Forward', 'Reload', '|', 'Save page as…', 'Print…', 'Translate page', '|', 'View page source', '|', 'Inspect'])
  const m = webMenuItems({}, { bot: false, canGoBack: true, canGoForward: false })
  assert.equal(m[0]!.enabled, true); assert.equal(m[1]!.enabled, false)
})
test('link, image and selection groups; page group drops out', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.test/' }), ['Open link in new tab', 'Open link in new window', 'Save link as…', 'Copy link address', '|', 'Inspect'])
  assert.deepEqual(labels({ mediaType: 'image', srcURL: 'https://a.test/i.png' }), ['Open image in new tab', 'Save image as…', 'Copy image', 'Copy image address', 'Search image with Google Lens', '|', 'Inspect'])
  assert.deepEqual(labels({ linkURL: 'https://a.test/', mediaType: 'image', srcURL: 'https://a.test/i.png', selectionText: 'hi' }).filter((l) => l === '|').length, 3)
  assert.deepEqual(labels({ selectionText: 'x'.repeat(40) }), ['Copy', 'Search the web for “' + 'x'.repeat(30) + '…”', 'Translate selection', 'Copy link to highlight', 'Print…', '|', 'Inspect'])
})
test('a link to a non-web scheme has no open-in-tab; data: images likewise', () => {
  assert.deepEqual(labels({ linkURL: 'mailto:a@b.c' }), ['Copy link address', 'Copy email address', '|', 'Inspect'])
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
  assert.deepEqual(labels({ linkURL: 'https://a.test/' }).slice(0, 4), ['Open link in new tab', 'Open link in new window', 'Save link as…', 'Copy link address'])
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

test('print chord is Cmd+P on the Mac, Ctrl+P elsewhere, nothing with Shift or Alt', () => {
  const k = { type: 'keyDown', code: 'KeyP', meta: false, control: false, alt: false, shift: false }
  assert.equal(isPrintKey({ ...k, meta: true }, true), true)
  assert.equal(isPrintKey({ ...k, control: true }, false), true)
  assert.equal(isPrintKey({ ...k, meta: true, shift: true }, true), false)
  assert.equal(isPrintKey({ ...k, control: true }, true), false)
})

test('every id the page menu can produce has an action in webMenu.ts', () => {
  const src = readFileSync(new URL('./webMenu.ts', import.meta.url), 'utf8')
  const p: MenuParams = { linkURL: 'https://a.test/', srcURL: 'https://a.test/x', mediaType: 'image', selectionText: 'https://a.test/', isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the'], mediaFlags: { canToggleControls: true, canShowPictureInPicture: true } }
  const ids = new Set<string>()
  for (const q of [p, { ...p, mediaType: 'video' }, { ...p, mediaType: 'audio' }, { linkURL: 'https://a.test/' }, {}] as MenuParams[]) for (const bot of [false, true]) for (const i of webMenuItems(q, { bot, canGoBack: true, canGoForward: true })) if (!i.separator && !i.submenu && i.enabled !== false && !i.id.startsWith('spell:')) ids.add(i.id)
  for (const id of ids) assert.ok(new RegExp(`(^|[\\s{,])'?${id}'?:`).test(src), `no action for ${id}`)
})

test('P36 rest: email, highlight link, writing direction, spell and emoji items', () => {
  assert.ok(labels({ linkURL: 'mailto:a@b.c' }).includes('Copy email address'))
  assert.equal(highlightUrl('https://a.test/p#x', 'Hello, world'), 'https://a.test/p#:~:text=Hello%2C%20world')
  assert.equal(highlightUrl('about:blank', 'hi'), undefined)
  assert.match(highlightUrl('https://a.test/', Array.from({ length: 80 }, (_, i) => `w${i}`).join(' '))!, /text=w0%20w1%20w2,w77%20w78%20w79$/)
  const m = webMenuItems({ isEditable: true }, { bot: false, canGoBack: false, canGoForward: false, spell: { enabled: true, active: ['en-US'], available: ['en-US', 'fr'] }, emoji: true })
  assert.deepEqual(m.filter((i) => ['spell-toggle', 'spell-langs', 'dir', 'emoji'].includes(i.id)).map((i) => i.id), ['spell-toggle', 'spell-langs', 'dir', 'emoji'])
  assert.deepEqual(m.find((i) => i.id === 'dir')!.submenu!.map((i) => i.id), ['dir:auto', 'dir:ltr', 'dir:rtl'])
  assert.equal(m.find((i) => i.id === 'spell-langs')!.submenu![0]!.checked, true)
  assert.ok(!webMenuItems({ isEditable: true }, { bot: true, canGoBack: false, canGoForward: false }).some((i) => i.id === 'dir'))
})

import { fileNameOf } from './webMenuLogic'
test('dev chords: element picker is mac-only, file names are safe', () => {
  const k = (o: object) => ({ type: 'keyDown', code: 'KeyC', meta: false, control: false, alt: false, shift: false, ...o })
  assert.equal(devKeyAction(k({ meta: true, alt: true }), true), 'inspect')
  assert.equal(devKeyAction(k({ control: true, shift: true }), false), null) // Ctrl+Shift+C is the coding chord
  assert.equal(fileNameOf('a/b: c', 'pdf'), 'a_b_ c.pdf')
  assert.equal(fileNameOf('  ', 'html'), 'page.html')
})

test('link menu: incognito and other profiles only when offered, owner tabs only', () => {
  const link = { linkURL: 'https://a.test/x' }
  const ids = (o: object) => webMenuItems(link, { bot: false, canGoBack: false, canGoForward: false, ...o }).map((i) => i.id)
  assert.ok(!ids({}).includes('open-link-private')) // a Private tab offers neither
  const got = webMenuItems(link, { bot: false, canGoBack: false, canGoForward: false, incognito: true, profiles: [{ id: 'default', name: 'Default' }, { id: 'ab12cd34', name: 'Work' }] })
  assert.deepEqual(got.filter((i) => /^open-link-(private|as)/.test(i.id)).map((i) => [i.id, i.label]), [['open-link-private', 'Open link in incognito window'], ['open-link-as:default', 'Open link as Default'], ['open-link-as:ab12cd34', 'Open link as Work']])
  assert.ok(!webMenuItems(link, { bot: true, canGoBack: false, canGoForward: false, incognito: true, profiles: [{ id: 'x', name: 'X' }] }).some((i) => i.id.startsWith('open-link-')))
  assert.ok(!webMenuItems({ linkURL: 'mailto:a@b.c' }, { bot: false, canGoBack: false, canGoForward: false, incognito: true }).some((i) => i.id === 'open-link-private'))
})

test('app text menu (NM-018): NSTextView order in Title Case, Look Up on a selection, system submenus, nothing on blank', async () => {
  const { appTextItems } = await import('./webMenuLogic')
  const ids = (l: { id: string }[]) => l.map((i) => i.id)
  const ed = appTextItems({ isEditable: true, selectionText: 'word', misspelledWord: 'wrod', dictionarySuggestions: ['word'], editFlags: { canCut: true, canCopy: true, canPaste: true } }, { spellEnabled: true })
  assert.deepEqual(ids(ed).filter((i) => i !== 'sep'), ['spell:0', 'add-dict', 'lookup', 'cut', 'copy', 'paste', 'paste-plain', 'select-all', 'spelling', 'substitutions', 'transformations', 'speech', 'services', 'share'])
  assert.equal(ed.find((i) => i.id === 'paste-plain')!.label, 'Paste and Match Style'); assert.equal(ed.find((i) => i.id === 'add-dict')!.label, 'Learn Spelling'); assert.equal(ed.find((i) => i.id === 'lookup')!.label, 'Look Up “word”')
  assert.equal(ed.find((i) => i.id === 'share')!.share, 'word'); assert.equal(ed.find((i) => i.id === 'services')!.role, 'services')
  assert.deepEqual(ids(appTextItems({ selectionText: 'hi' }, { spellEnabled: true })).filter((i) => i !== 'sep'), ['lookup', 'copy', 'services', 'share'])
  assert.deepEqual(appTextItems({}, { spellEnabled: true }), [])
  assert.deepEqual(ids(appTextItems({ isEditable: true }, { spellEnabled: false })).filter((i) => i !== 'sep'), ['cut', 'copy', 'paste', 'paste-plain', 'select-all', 'spelling', 'substitutions', 'speech', 'services'])
})

test('page menu adds Look Up, Services and Share on a selection and a link, on the Mac only', async () => {
  const { webMenuItems } = await import('./webMenuLogic')
  const o = { bot: false, canGoBack: false, canGoForward: false }
  const sel = webMenuItems({ selectionText: 'hello' }, { ...o, mac: true }).map((i) => i.id)
  assert.ok(sel.includes('lookup') && sel.includes('services') && sel.includes('share'))
  assert.ok(webMenuItems({ linkURL: 'https://a.test/' }, { ...o, mac: true }).some((i) => i.id === 'share'))
  assert.ok(!webMenuItems({ selectionText: 'hello' }, o).some((i) => i.id === 'share'))
  assert.ok(!webMenuItems({ selectionText: 'hello' }, { ...o, bot: true, mac: true }).some((i) => i.id === 'share'))
})

test('Transformations: upper, lower and capitalize each word; only for a selection in a field', async () => {
  const { transformText, appTextItems } = await import('./webMenuLogic')
  assert.equal(transformText('upper', 'a b'), 'A B'); assert.equal(transformText('lower', 'A B'), 'a b'); assert.equal(transformText('capitalize', "hELLO wORLD it's"), "Hello World It's")
  assert.ok(!appTextItems({ isEditable: true }, { spellEnabled: true }).some((i) => i.id === 'transformations'))
  assert.ok(!appTextItems({ selectionText: 'x'.repeat(1000), isEditable: true }, { spellEnabled: true }).some((i) => i.id === 'transformations'))
})

// sec-2-03
test('a mailto: link with a bad percent escape builds the menu and copies the text as written', () => {
  for (const u of ['mailto:%E0%A4%A@x.example', 'mailto:%', 'mailto:a%zz@b.c?subject=%']) {
    assert.doesNotThrow(() => webMenuItems({ linkURL: u } as MenuParams, { bot: false, canGoBack: false, canGoForward: false }), u)
    assert.ok(webMenuItems({ linkURL: u } as MenuParams, { bot: false, canGoBack: false, canGoForward: false }).some((i) => i.id === 'copy-email'), u)
  }
  assert.equal(mailOf('mailto:%E0%A4%A@x.example'), '%E0%A4%A@x.example')
  assert.equal(mailOf('MAILTO:a%20b@c.d?x=1'), 'a b@c.d')
  assert.equal(mailOf('https://x.example'), undefined)
  assert.equal(safeDecode('%E0%A4%A'), '%E0%A4%A')
  assert.equal(safeDecode('a%2Fb'), 'a/b')
})
