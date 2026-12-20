import test from 'node:test'
import assert from 'node:assert/strict'
import { browserOscUrl, BROWSER_SHIM_SH } from './browsershim.js'

test('only an http(s) address in an open payload is taken', () => {
  assert.equal(browserOscUrl('open;https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(browserOscUrl('open;javascript:alert(1)'), null)
  assert.equal(browserOscUrl('open;http://a b'), null)
  assert.equal(browserOscUrl('open;http://a\x1b[31m'), null)
  assert.equal(browserOscUrl('close;http://a'), null)
})
test('the shim prints the sequence and refuses other schemes', () => {
  assert.match(BROWSER_SHIM_SH, /7777;open;/)
  assert.match(BROWSER_SHIM_SH, /http:\/\/\*\|https:\/\/\*/)
})
