import test from 'node:test'
import assert from 'node:assert/strict'
import { linkText } from '../renderer/src/lib/linkBubble'

test('linkText drops the slash of a bare origin only', () => {
  assert.equal(linkText('https://example.com/'), 'https://example.com')
  assert.equal(linkText('https://example.com/a/'), 'https://example.com/a/')
  assert.equal(linkText('https://example.com/?q=1'), 'https://example.com/?q=1')
})

test('wide and toast timings follow Chrome', async () => {
  const { EXPAND_MS, SHOW_MS, HIDE_MS } = await import('../renderer/src/lib/linkBubble')
  assert.ok(SHOW_MS < HIDE_MS && HIDE_MS < EXPAND_MS)
  assert.equal(EXPAND_MS, 1600)
})
