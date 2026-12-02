import assert from 'node:assert/strict'
import { test } from 'node:test'
import { elideUrl, elideUrls } from '../renderer/src/lib/elideUrl'

test('a short address is untouched', () => assert.equal(elideUrl('http://127.0.0.1:5391/p6'), 'http://127.0.0.1:5391/p6'))
test('a long address keeps its host and the end of the path, cut in the middle', () => {
  const u = 'http://127.0.0.1:53919/orders/2026/11/some-very-long-segment/that/goes/on/page-eleven'
  const e = elideUrl(u)
  assert.ok(e.length <= 52)
  assert.ok(e.startsWith('http://127.0.0.1:53919/'))
  assert.ok(e.endsWith('page-eleven'))
  assert.ok(e.includes('…'))
})
test('only the address inside a sentence is elided', () => {
  const u = `https://example.com/${'a'.repeat(80)}/end`
  const s = elideUrls(`New tab ${u} on example.com`)
  assert.ok(s.startsWith('New tab https://example.com/'))
  assert.ok(s.endsWith('/end'), 'the host the address already shows is not repeated')
  assert.ok(s.length < 80)
  assert.equal(elideUrls('Open https://a.com/x on b.com'), 'Open https://a.com/x on b.com')
})
test('a port on the address does not stop the repeated host from being dropped', () => assert.equal(elideUrls('New tab http://127.0.0.1:53919/p2 on 127.0.0.1'), 'New tab http://127.0.0.1:53919/p2'))
test('the whole host and port survive elision, even when it eats the budget', () => {
  const u = `https://accounts.google.com.verify-login.attacker.example:8443/signin/v2/${'x'.repeat(90)}/end`
  for (const max of [52, 72, 20]) {
    const e = elideUrl(u, max)
    assert.ok(e.startsWith('https://accounts.google.com.verify-login.attacker.example:8443'), `max ${max}: ${e}`)
  }
  assert.ok(elideUrls(`Fetch ${u}`, 72).includes('attacker.example:8443'))
})
