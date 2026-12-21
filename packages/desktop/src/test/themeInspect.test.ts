import test from 'node:test'
import assert from 'node:assert/strict'
import { rgbToHex } from '../renderer/src/lib/themeInspect'

test('rgbToHex reads computed colours and skips transparent ones', () => {
  assert.equal(rgbToHex('rgb(30, 30, 30)'), '#1e1e1e')
  assert.equal(rgbToHex('rgba(255, 0, 0, 0.5)'), '#ff0000')
  assert.equal(rgbToHex('rgba(0, 0, 0, 0)'), null)
  assert.equal(rgbToHex('transparent'), null)
})
