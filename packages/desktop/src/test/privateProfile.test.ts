import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// sec-2-02: the Private profile's downloads, permission answers and zoom must not reach the files the Default profile keeps. These are Electron paths, so the wiring is guarded here.
const web = readFileSync(new URL('../main/web.ts', import.meta.url), 'utf8')
test('web.ts hands the Private flag to downloads, permissions and zoom', () => {
  assert.match(web, /prof === PRIVATE_PROFILE\)/, 'lock() learns which session is Private')
  assert.match(web, /trackDownload\(item, join\(dir, name\), priv\)/)
  assert.match(web, /const permStore = priv \? memoryPermStore\(\) : undefined/)
  assert.match(web, /permissionRequest\(bot, permStore\)/)
  assert.match(web, /permissionCheck\(bot, permStore\)/)
  assert.match(web, /installWebZoom\(wc, isBotSession\(wc\.session\) \|\| isPrivateSession\(wc\.session\)\)/)
})
