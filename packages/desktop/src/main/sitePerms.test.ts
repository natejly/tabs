import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SitePermissions } from '@boathouse/protocol'
import { wantsText } from '../shared/sitePermLabels'
import { checkAllowed, cleanSitePerms, decide, dismissKey, forgetSite, kindsOf, MAX_DISMISSALS, memoryPermStore, permOrigin, rememberAnswer, sameOrigin, screenShareMessage, setSitePerm } from './sitePerms'

const H = 'https://meet.example'
const ask = (who: 'owner' | 'bot', p: string, d: object = {}, stored = {}, dismissals = {}) => decide(who, p, { requestingUrl: `${H}/room`, ...d }, stored, `${H}/room`, dismissals)

test('classification: media is camera and/or microphone, a request for both is one prompt naming both', () => {
  assert.deepEqual(kindsOf('media', { mediaTypes: ['video'] }), ['camera'])
  assert.deepEqual(kindsOf('media', { mediaTypes: ['audio'] }), ['microphone'])
  assert.deepEqual(kindsOf('media', { mediaTypes: ['video', 'audio'] }), ['camera', 'microphone'])
  assert.deepEqual(kindsOf('media', { mediaType: 'video' }), ['camera'])
  assert.deepEqual(kindsOf('media', { mediaType: 'unknown' }), ['camera', 'microphone'])
  assert.deepEqual(kindsOf('media', {}), ['camera', 'microphone'])
  assert.deepEqual(kindsOf('media', { mediaTypes: [] }), [])
  for (const p of ['geolocation', 'notifications', 'clipboard-read']) assert.deepEqual(kindsOf(p), [p])
  for (const p of ['midi', 'midiSysex', 'hid', 'serial', 'usb', 'openExternal', 'idle-detection', 'storage-access', 'display-capture', 'window-management', 'mystery']) assert.deepEqual(kindsOf(p), [], p)
})

test('origin: requesting frame first, https or localhost only, never credentials', () => {
  assert.equal(permOrigin('https://a.example/x?y#z'), 'https://a.example')
  assert.equal(permOrigin('http://localhost:3000/'), 'http://localhost:3000')
  assert.equal(permOrigin('http://127.0.0.1:8080/a'), 'http://127.0.0.1:8080')
  assert.equal(permOrigin('http://[::1]:9/'), 'http://[::1]:9')
  assert.equal(permOrigin('http://app.localhost/'), 'http://app.localhost')
  assert.equal(permOrigin('http://example.com/'), null)
  assert.equal(permOrigin('http://192.168.1.2/'), null)
  assert.equal(permOrigin('https://u:p@a.example/'), null)
  for (const u of ['file:///x', 'about:blank', 'data:text/html,x', 'chrome://x', 'blob:https://a.example/1', 'not a url', '']) assert.equal(permOrigin(u), null, u)
  assert.equal(permOrigin(undefined, 'https://sec.example', 'https://page.example/'), 'https://sec.example')
  assert.equal(permOrigin(undefined, undefined, 'https://page.example/p'), 'https://page.example')
  assert.equal(permOrigin('http://evil.example/', 'https://good.example'), null, 'a bad first candidate is not skipped over')
  assert.equal(permOrigin('bad', 'https://good.example'), 'https://good.example', 'an unparseable one is')
})

test('owner: free permissions allow with no prompt on any origin', () => {
  for (const p of ['fullscreen', 'clipboard-sanitized-write', 'pointerLock']) assert.equal(decide('owner', p, { requestingUrl: 'http://example.com/' }, {}).t, 'allow', p)
})

test('owner: the five prompted permissions prompt, naming only what is undecided', () => {
  assert.deepEqual(ask('owner', 'geolocation'), { t: 'prompt', kinds: ['geolocation'] })
  assert.deepEqual(ask('owner', 'notifications'), { t: 'prompt', kinds: ['notifications'] })
  assert.deepEqual(ask('owner', 'clipboard-read'), { t: 'prompt', kinds: ['clipboard-read'] })
  assert.deepEqual(ask('owner', 'media', { mediaTypes: ['video', 'audio'] }), { t: 'prompt', kinds: ['camera', 'microphone'] })
  assert.deepEqual(ask('owner', 'media', { mediaTypes: ['video', 'audio'] }, { [H]: { camera: 'allow' } }), { t: 'prompt', kinds: ['microphone'] })
})

test('owner: stored Allow allows (with the device kinds for the OS check), stored Block denies, other origins and kinds are unaffected', () => {
  assert.deepEqual(ask('owner', 'geolocation', {}, { [H]: { geolocation: 'allow' } }), { t: 'allow', kinds: ['geolocation'] })
  assert.deepEqual(ask('owner', 'media', { mediaTypes: ['video', 'audio'] }, { [H]: { camera: 'allow', microphone: 'allow' } }), { t: 'allow', kinds: ['camera', 'microphone'] })
  assert.equal(ask('owner', 'geolocation', {}, { [H]: { geolocation: 'block' } }).t, 'deny')
  assert.equal(ask('owner', 'media', { mediaTypes: ['video', 'audio'] }, { [H]: { camera: 'allow', microphone: 'block' } }).t, 'deny')
  assert.equal(ask('owner', 'geolocation', {}, { 'https://other.example': { geolocation: 'allow' } }).t, 'prompt')
  assert.equal(ask('owner', 'geolocation', {}, { [H]: { camera: 'allow' } }).t, 'prompt')
  assert.equal(ask('owner', 'geolocation', {}, { 'http://meet.example': { geolocation: 'allow' } }).t, 'prompt', 'scheme is part of the origin')
})

test('owner: a non-secure top-level origin is denied before any prompt, even with a stored Allow', () => {
  const bad = 'http://example.com/'
  assert.equal(decide('owner', 'geolocation', { requestingUrl: bad }, {}, bad).t, 'deny')
  assert.equal(decide('owner', 'geolocation', { requestingUrl: bad }, { 'http://example.com': { geolocation: 'allow' } }, bad).t, 'deny')
  assert.equal(decide('owner', 'media', { requestingUrl: bad, mediaTypes: ['video'] }, {}, bad).t, 'deny')
  for (const u of ['http://localhost:4000/', 'http://127.0.0.1:4000/']) assert.equal(decide('owner', 'geolocation', { requestingUrl: u }, {}, u).t, 'prompt', u)
  assert.equal(decide('owner', 'geolocation', {}, {}).t, 'deny', 'no top-level page at all')
  assert.equal(decide('owner', 'geolocation', {}, {}, 'https://wc.example/').t, 'prompt', 'a request with no frame url is the page itself')
})

test('a cross-origin frame never gets a stored Allow, a prompt or a card: decisions follow the address bar, not the iframe', () => {
  const top = 'https://evil.example/', frame = 'https://meet.example/room'
  const stored = { [H]: { camera: 'allow', geolocation: 'allow' }, 'https://evil.example': { geolocation: 'allow' } } as const
  for (const who of ['owner', 'bot'] as const) {
    assert.equal(decide(who, 'media', { requestingUrl: frame, mediaTypes: ['video'] }, stored, top).t, 'deny', who)
    assert.equal(decide(who, 'geolocation', { requestingUrl: frame }, stored, top).t, 'deny', who)
    assert.equal(decide(who, 'geolocation', { securityOrigin: 'https://meet.example' }, stored, top).t, 'deny', who)
  }
  // the embedding site's own Allow does not extend to a frame either
  assert.equal(decide('owner', 'geolocation', { requestingUrl: 'https://frame.example/' }, stored, top).t, 'deny')
  // the same site's own request is judged on the top origin, with the stored key of that origin
  assert.deepEqual(decide('owner', 'geolocation', { requestingUrl: `${H}/other/path` }, stored, `${H}/room`), { t: 'allow', kinds: ['geolocation'] })
  // the check handler too
  assert.equal(checkAllowed('owner', 'geolocation', { requestingUrl: frame }, stored, top), false)
  assert.equal(checkAllowed('owner', 'geolocation', { requestingUrl: top }, stored, top), true)
  assert.equal(checkAllowed('owner', 'geolocation', { requestingUrl: 'not a url' }, stored, top), false)
})

test('owner: three dismissals of one origin and permission deny without a prompt; other kinds and origins still ask', () => {
  const d = { [dismissKey(H, 'geolocation')]: MAX_DISMISSALS - 1 }
  assert.equal(ask('owner', 'geolocation', {}, {}, d).t, 'prompt')
  assert.equal(ask('owner', 'geolocation', {}, {}, { [dismissKey(H, 'geolocation')]: MAX_DISMISSALS }).t, 'deny')
  assert.equal(ask('owner', 'notifications', {}, {}, { [dismissKey(H, 'geolocation')]: MAX_DISMISSALS }).t, 'prompt')
  assert.equal(decide('owner', 'geolocation', { requestingUrl: 'https://b.example/' }, {}, 'https://b.example/', { [dismissKey(H, 'geolocation')]: MAX_DISMISSALS }).t, 'prompt')
  assert.equal(ask('owner', 'geolocation', {}, { [H]: { geolocation: 'allow' } }, { [dismissKey(H, 'geolocation')]: MAX_DISMISSALS }).t, 'allow', 'a stored Allow still works')
})

test('owner: everything else is refused', () => {
  for (const p of ['midi', 'midiSysex', 'hid', 'serial', 'usb', 'keyboardLock', 'openExternal', 'idle-detection', 'storage-access', 'top-level-storage-access', 'window-management', 'display-capture', 'mystery', '']) assert.equal(ask('owner', p).t, 'deny', p)
})

test('bot: camera, microphone and location need an approval card; everything else, fullscreen included, is refused', () => {
  assert.deepEqual(ask('bot', 'geolocation'), { t: 'approval', kinds: ['geolocation'] })
  assert.deepEqual(ask('bot', 'media', { mediaTypes: ['video'] }), { t: 'approval', kinds: ['camera'] })
  assert.deepEqual(ask('bot', 'media', { mediaTypes: ['video', 'audio'] }), { t: 'approval', kinds: ['camera', 'microphone'] })
  for (const p of ['fullscreen', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'pointerLock', 'midi', 'hid', 'serial', 'usb', 'openExternal', 'storage-access', 'display-capture', 'mystery']) assert.equal(ask('bot', p).t, 'deny', p)
})

test('bot: stored decisions are never consulted (always a card), a non-secure origin is refused', () => {
  const stored = { [H]: { camera: 'allow', geolocation: 'allow' } } as const
  assert.deepEqual(ask('bot', 'geolocation', {}, stored), { t: 'approval', kinds: ['geolocation'] })
  assert.equal(decide('bot', 'geolocation', { requestingUrl: 'http://example.com/' }, {}, 'http://example.com/').t, 'deny')
  assert.equal(decide('bot', 'geolocation', {}, {}).t, 'deny')
})

test('the synchronous check: owner true only for a stored Allow on a secure origin (or a free one); bot always false', () => {
  const st: SitePermissions = { [H]: { geolocation: 'allow', camera: 'allow', notifications: 'block' } }
  const c = (who: 'owner' | 'bot', p: string, d: object = {}, s: SitePermissions = st) => checkAllowed(who, p, { requestingUrl: `${H}/`, ...d }, s, `${H}/`)
  assert.equal(c('owner', 'geolocation'), true)
  assert.equal(c('owner', 'notifications'), false)
  assert.equal(c('owner', 'clipboard-read'), false)
  assert.equal(c('owner', 'geolocation', {}, {}), false)
  assert.equal(c('owner', 'media', { mediaType: 'video' }), true)
  assert.equal(c('owner', 'media', { mediaType: 'audio' }), false)
  assert.equal(c('owner', 'media', { mediaType: 'unknown' }), true, 'enumerateDevices: either device allowed')
  assert.equal(c('owner', 'media', { mediaTypes: ['video', 'audio'] }), false, 'both asked: both needed')
  assert.equal(checkAllowed('owner', 'geolocation', { requestingUrl: 'http://example.com/' }, { 'http://example.com': { geolocation: 'allow' } }, 'http://example.com/'), false)
  for (const p of ['fullscreen', 'clipboard-sanitized-write']) assert.equal(c('owner', p), true, p)
  for (const p of ['midi', 'hid', 'openExternal', 'mystery']) assert.equal(c('owner', p), false, p)
  for (const p of ['geolocation', 'media', 'fullscreen', 'clipboard-sanitized-write', 'notifications']) assert.equal(c('bot', p, { mediaType: 'video' }), false, p)
})

test('storage: ask deletes the key (and an empty origin), unknown things change nothing, a prompt answer covers every kind it named', () => {
  let p = rememberAnswer({}, H, ['camera', 'microphone'], true)
  assert.deepEqual(p, { [H]: { camera: 'allow', microphone: 'allow' } })
  p = setSitePerm(p, H, 'camera', 'block')
  assert.deepEqual(p[H], { camera: 'block', microphone: 'allow' })
  p = setSitePerm(p, H, 'camera', 'ask')
  assert.deepEqual(p[H], { microphone: 'allow' })
  p = setSitePerm(p, H, 'microphone', 'ask')
  assert.deepEqual(p, {})
  const base = { [H]: { camera: 'allow' as const } }
  assert.equal(setSitePerm(base, 'http://example.com', 'camera', 'allow'), base)
  assert.equal(setSitePerm(base, H, 'midi', 'allow'), base)
  assert.equal(setSitePerm(base, H, 'camera', 'maybe'), base)
  assert.equal(setSitePerm(base, `${H}/path`, 'camera', 'allow'), base)
  assert.deepEqual(forgetSite({ ...base, 'https://b.example': { geolocation: 'block' } }, H), { 'https://b.example': { geolocation: 'block' } })
  assert.deepEqual(rememberAnswer({}, H, ['geolocation'], false), { [H]: { geolocation: 'block' } })
})

test('storage: a hand-edited file is cleaned (secure origins, known kinds, allow/block only)', () => {
  assert.deepEqual(cleanSitePerms({ [H]: { camera: 'allow', midi: 'allow', geolocation: 'maybe', notifications: 'block' }, 'http://example.com': { camera: 'allow' }, 'https://x.example/path': { camera: 'allow' }, 'https://empty.example': {}, 'https://n.example': 7 }), { [H]: { camera: 'allow', notifications: 'block' } })
  for (const v of [null, undefined, 3, 'x', []]) assert.deepEqual(cleanSitePerms(v), {})
})

test('prompt wording', () => {
  assert.equal(wantsText(['camera']), 'use your camera')
  assert.equal(wantsText(['camera', 'microphone']), 'use your camera and microphone')
  assert.equal(wantsText(['geolocation']), 'use your location')
  assert.equal(wantsText(['notifications']), 'show notifications')
  assert.equal(wantsText(['clipboard-read']), 'read your clipboard')
})

test('a queued request only runs while the page is still on the origin that asked', () => {
  assert.equal(sameOrigin('https://a.example/x', 'https://a.example/y#z'), true)
  assert.equal(sameOrigin('https://a.example/', 'https://b.example/'), false, 'the page moved on while the request waited behind a prompt')
  assert.equal(sameOrigin('http://a.example/', 'http://a.example/'), false, 'not a secure origin: never prompted')
  assert.equal(sameOrigin(undefined, 'https://a.example/'), false)
})

// sec-1-11
test('screen share: names the site, and only a visible secure top page gets the question', () => {
  assert.equal(screenShareMessage('https://meet.example.com/x', undefined, 'visible'), 'https://meet.example.com wants to share your screen')
  assert.equal(screenShareMessage('https://meet.example.com/x', 'https://meet.example.com/frame', 'visible'), 'https://meet.example.com wants to share your screen')
  for (const vis of ['hidden', 'prerender', 'timeout', 'error', undefined, true]) assert.equal(screenShareMessage('https://meet.example.com/', undefined, vis), null, String(vis))
  assert.equal(screenShareMessage('https://meet.example.com/', 'https://evil.example/', 'visible'), null, 'an embedded frame of another origin')
  assert.equal(screenShareMessage('http://meet.example.com/', undefined, 'visible'), null, 'not a secure origin')
  assert.equal(screenShareMessage(undefined, undefined, 'visible'), null)
})

// sec-2-02
test('a Private profile keeps its answers in memory: it sees none of the saved site settings and leaves none behind', () => {
  const a = memoryPermStore(), b = memoryPermStore()
  assert.deepEqual(a.get(), {})
  a.set(rememberAnswer(a.get(), 'https://meet.example.com', ['camera'], true))
  assert.equal(a.get()['https://meet.example.com']?.camera, 'allow')
  assert.deepEqual(b.get(), {}, 'each store is its own')
})
