import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromeTarget, openInChrome, EXTENSION_ID } from './chromeHandoff'

const log: string[] = []
const io = (chromeFails = false) => ({ chrome: async (t: string) => { if (chromeFails) throw new Error('no chrome'); log.push(`chrome ${t}`) }, fallback: async (u: string) => { log.push(`default ${u}`) } })

test('only http and https reach Chrome', () => {
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'chrome-extension://x/y', 'x-apple.systempreferences:a', 'vscode://file/a', 'ftp://a', '', 'not a url', 42, null]) assert.equal(chromeTarget(u, 'b1', true), null, String(u))
})
test('paired: the extension handoff page carries the Bot and the encoded page; unpaired or a bad Bot id: the page itself', () => {
  const t = chromeTarget('https://example.com/a?b=1&c=2#x', 'bot-1', true)!
  const u = new URL(t)
  assert.equal(u.protocol, 'chrome-extension:'); assert.equal(u.host, EXTENSION_ID); assert.equal(u.pathname, '/handoff.html')
  assert.equal(u.searchParams.get('bot'), 'bot-1'); assert.equal(u.searchParams.get('url'), 'https://example.com/a?b=1&c=2#x')
  assert.equal(chromeTarget('https://example.com/', 'bot-1', false), 'https://example.com/')
  assert.equal(chromeTarget('https://example.com/', 'a b&c', true), 'https://example.com/')
  assert.equal(chromeTarget('https://example.com/', undefined, true), 'https://example.com/')
})
test('openInChrome: Chrome on macOS, the default browser when Chrome is missing or off macOS, nothing for a bad URL', async () => {
  log.length = 0
  assert.equal(await openInChrome('https://a.test/', 'b1', true, 'darwin', io()), 'chrome')
  assert.match(log.pop()!, /^chrome chrome-extension:\/\//)
  assert.equal(await openInChrome('https://a.test/', 'b1', true, 'darwin', io(true)), 'default')
  assert.equal(log.pop(), 'default https://a.test/')
  assert.equal(await openInChrome('https://a.test/', 'b1', true, 'linux', io()), 'default')
  const n = log.length
  assert.equal(await openInChrome('file:///x', 'b1', true, 'darwin', io()), 'bad-url')
  assert.equal(log.length, n)
})
