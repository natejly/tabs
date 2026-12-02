import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromeTarget, openInChrome } from './chromeHandoff'

const log: string[] = []
const io = (chromeFails = false) => ({ chrome: async (t: string) => { if (chromeFails) throw new Error('no chrome'); log.push(`chrome ${t}`) }, fallback: async (u: string) => { log.push(`default ${u}`) } })

test('only http and https reach Chrome', () => {
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'chrome-extension://x/y', 'x-apple.systempreferences:a', 'vscode://file/a', 'ftp://a', '', 'not a url', 42, null]) assert.equal(chromeTarget(u), null, String(u))
  assert.equal(chromeTarget('https://example.com/a?b=1&c=2#x'), 'https://example.com/a?b=1&c=2#x')
})
test('openInChrome: Chrome on macOS, the default browser when Chrome is missing or off macOS, nothing for a bad URL; never an extension page', async () => {
  log.length = 0
  assert.equal(await openInChrome('https://a.test/', 'darwin', io()), 'chrome')
  assert.equal(log.pop(), 'chrome https://a.test/')
  assert.equal(await openInChrome('https://a.test/', 'darwin', io(true)), 'default')
  assert.equal(log.pop(), 'default https://a.test/')
  assert.equal(await openInChrome('https://a.test/', 'linux', io()), 'default')
  const n = log.length
  assert.equal(await openInChrome('file:///x', 'darwin', io()), 'bad-url')
  assert.equal(log.length, n)
})

test('a long address (a search result, an OAuth link) still opens', async () => {
  const long = `https://example.com/search?q=${'x'.repeat(5000)}`
  assert.equal(chromeTarget(long), long)
  assert.equal(chromeTarget(`https://example.com/?q=${'y'.repeat(40_000)}`), null, 'beyond any sane address')
  log.length = 0
  assert.equal(await openInChrome(long, 'darwin', io()), 'chrome')
  assert.deepEqual(log, [`chrome ${long}`])
})
