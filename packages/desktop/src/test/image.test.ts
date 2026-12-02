import assert from 'node:assert/strict'
import test from 'node:test'
import { fitSize } from '../renderer/src/lib/image'

test('fitSize caps the long edge, keeps aspect, never upscales', () => {
  assert.deepEqual(fitSize(8000, 4000), { w: 2048, h: 1024 })
  assert.deepEqual(fitSize(3000, 6000), { w: 1024, h: 2048 })
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 })
  assert.deepEqual(fitSize(20000, 3), { w: 2048, h: 1 })
})
