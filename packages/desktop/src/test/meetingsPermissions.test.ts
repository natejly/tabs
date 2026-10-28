import assert from 'node:assert/strict'
import { test } from 'node:test'
import { permissionAllowed as ok } from '../main/permissions'

const dev = 'http://localhost:5173'
const mainDev = { isMainFrame: true, requestingUrl: `${dev}/` }
const mainFile = { isMainFrame: true, requestingUrl: 'file:///Applications/Boathouse.app/Contents/Resources/app/out/renderer/index.html' }

test('meetings: audio-only media from the app main frame is allowed (request and check forms)', () => {
  assert.equal(ok('media', { ...mainDev, mediaTypes: ['audio'] }, true, dev), true)
  assert.equal(ok('media', { ...mainDev, mediaType: 'audio' }, true, dev), true)
  assert.equal(ok('media', { ...mainFile, mediaTypes: ['audio'] }, true), true)
})

test('meetings: video, screen and mixed media are denied', () => {
  assert.equal(ok('media', { ...mainDev, mediaTypes: ['video'] }, true, dev), false)
  assert.equal(ok('media', { ...mainDev, mediaTypes: ['audio', 'video'] }, true, dev), false)
  assert.equal(ok('media', { ...mainDev, mediaType: 'video' }, true, dev), false)
  assert.equal(ok('media', { ...mainDev, mediaType: 'unknown' }, true, dev), false)
  assert.equal(ok('media', { ...mainDev }, true, dev), false)
  assert.equal(ok('media', { ...mainDev, mediaTypes: [] }, true, dev), false)
})

test('meetings: canvas frames, sub-frames, remote origins and a missing webContents get no media', () => {
  assert.equal(ok('media', { isMainFrame: false, requestingUrl: 'canvas://c/abc/1', mediaTypes: ['audio'] }, true, dev), false)
  assert.equal(ok('media', { isMainFrame: true, requestingUrl: 'canvas://c/abc/1', mediaTypes: ['audio'] }, true), false)
  assert.equal(ok('media', { isMainFrame: false, requestingUrl: `${dev}/`, mediaTypes: ['audio'] }, true, dev), false)
  assert.equal(ok('media', { isMainFrame: true, requestingUrl: 'https://evil.example/', mediaTypes: ['audio'] }, true, dev), false)
  assert.equal(ok('media', { isMainFrame: true, requestingUrl: 'https://evil.example/', mediaTypes: ['audio'] }, true), false)
  assert.equal(ok('media', { isMainFrame: true, requestingUrl: `${dev}.evil.example/`, mediaTypes: ['audio'] }, true, dev), false)
  assert.equal(ok('media', { ...mainDev, mediaTypes: ['audio'] }, false, dev), false)
  assert.equal(ok('media', undefined, true, dev), false)
})

test('meetings: every other permission stays denied; clipboard write stays allowed', () => {
  for (const p of ['display-capture', 'geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read']) assert.equal(ok(p, { ...mainDev, mediaTypes: ['audio'] }, true, dev), false, p)
  assert.equal(ok('clipboard-sanitized-write', undefined, true), true)
})

test('local-fonts: only the app\'s own main frame', () => {
  assert.equal(ok('local-fonts', { ...mainDev }, true, dev), true)
  assert.equal(ok('local-fonts', { isMainFrame: false, requestingUrl: `${dev}/` }, true, dev), false)
  assert.equal(ok('local-fonts', { isMainFrame: true, requestingUrl: 'https://evil.example/' }, true, dev), false)
})

test('fullscreen: only the app\'s own main frame', () => {
  assert.equal(ok('fullscreen', { ...mainDev }, true, dev), true)
  assert.equal(ok('fullscreen', { ...mainDev }, false, dev), false)
  assert.equal(ok('fullscreen', { isMainFrame: false, requestingUrl: `${dev}/` }, true, dev), false)
  assert.equal(ok('fullscreen', { isMainFrame: true, requestingUrl: 'https://evil.example/' }, true, dev), false)
})
