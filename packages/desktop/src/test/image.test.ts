import assert from 'node:assert/strict'
import test from 'node:test'
import { fitSize, imageFile, splitForMessage } from '../renderer/src/lib/image'

test('fitSize caps the long edge, keeps aspect, never upscales', () => {
  assert.deepEqual(fitSize(8000, 4000), { w: 2048, h: 1024 })
  assert.deepEqual(fitSize(3000, 6000), { w: 1024, h: 2048 })
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 })
  assert.deepEqual(fitSize(20000, 3), { w: 2048, h: 1 })
})

test('pictures past what one request takes go along as files: by count, by total size, and one too heavy on its own', () => {
  const im = (mb: number) => ({ mediaType: 'image/png', dataBase64: 'A'.repeat(Math.ceil((mb * 1024 * 1024) / 0.75)) })
  const add = (n: number, mb: number) => Array.from({ length: n }, (_, i) => ({ image: im(mb), id: i }))
  const ids = (r: { inline: { id: number }[]; files: { id: number }[] }) => [r.inline.length, r.files.map((x) => x.id)]
  assert.deepEqual(ids(splitForMessage([], add(3, 0.1))), [3, []])
  assert.deepEqual(ids(splitForMessage(add(18, 0.01).map((x) => x.image), add(4, 0.01))), [2, [2, 3]], 'at most 20 in one message, counting the ones already there')
  assert.deepEqual(ids(splitForMessage([], add(6, 3.9))), [5, [5]], '20 MB together')
  assert.deepEqual(ids(splitForMessage([], [...add(1, 6), ...add(1, 1)])), [1, [0]], 'a heavy original does not take the others with it')
})

test('a picture that goes along as a file is the prepared copy, not the original a model could not be shown', async () => {
  const b64 = (s: string) => Buffer.from(s).toString('base64')
  const big = new File(['a much bigger original'], 'IMG 1.v2.PNG', { type: 'image/png' })
  const jpg = imageFile({ mediaType: 'image/jpeg', dataBase64: b64('small') }, big)
  assert.deepEqual([jpg.name, jpg.type, await jpg.text()], ['IMG 1.v2.jpg', 'image/jpeg', 'small'])
  const png = imageFile({ mediaType: 'image/png', dataBase64: b64('small') }, big)
  assert.deepEqual([png.name, png.type, await png.text()], ['IMG 1.v2.PNG', 'image/png', 'small'])
  assert.equal(imageFile({ mediaType: 'image/png', dataBase64: b64('a much bigger original') }, big), big, 'an original that was kept as it is goes as itself')
})
