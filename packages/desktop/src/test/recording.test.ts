import assert from 'node:assert/strict'
import { test } from 'node:test'
import { glide, keyLabel, recExt, recMime } from '../shared/recording'

test('recording picks MP4 when the browser can write it, else WebM, else nothing', () => {
  assert.deepEqual(recMime((m) => m.startsWith('video/mp4')), { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' })
  assert.deepEqual(recMime((m) => m === 'video/webm'), { mime: 'video/webm', ext: 'webm' })
  assert.equal(recMime(() => false), null)
})
test('key chips: shortcuts and names, bare modifiers skipped', () => {
  assert.equal(keyLabel('Shift', {}), null)
  assert.equal(keyLabel('s', { meta: true }), '⌘S')
  assert.equal(keyLabel('A', { shift: true }), 'A')
  assert.equal(keyLabel('Enter', {}), '↩')
  assert.equal(keyLabel('Tab', { shift: true }), '⇧⇥')
})
test('the cursor glides from start to end and stays inside', () => {
  const a = { x: 0, y: 0 }, b = { x: 100, y: 50 }
  assert.deepEqual(glide(a, b, 0), a)
  assert.deepEqual(glide(a, b, 1), b)
  assert.deepEqual(glide(a, b, 0.5), { x: 50, y: 25 })
  assert.deepEqual(glide(a, b, 9), b)
})
test('only mp4 and webm are saved', () => {
  assert.equal(recExt('mp4'), 'mp4'); assert.equal(recExt('../x'), null)
})
