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

// sec-2-02 (round 2): "Always allow" for popups and app links in a Private tab stays in memory and never reads or writes the Default lists.
import { isPrivateSession, markPrivateSession } from '../main/privateSession'
test('privateSession marks only the sessions it was told about', () => {
  const a = {} as never, b = {} as never
  markPrivateSession(a)
  assert.equal(isPrivateSession(a), true)
  assert.equal(isPrivateSession(b), false)
})
test('popup and app-link allow lists are chosen by the Private flag, and Private never writes a file', () => {
  const popups = readFileSync(new URL('../main/popups.ts', import.meta.url), 'utf8'), dialogs = readFileSync(new URL('../main/pageDialogs.ts', import.meta.url), 'utf8')
  assert.match(popups, /allowListFor\(wc\)/); assert.doesNotMatch(popups, /popupAllowed\(allowList\(\)/)
  assert.match(popups, /isPrivateSession\(wc\.session\)\) \{ const n = withPopupAllowed\(privateAllow[^}]*\} else allowSite\(site\)/)
  assert.match(dialogs, /externalAllowed\(list\(\), scheme, origin\)/); assert.doesNotMatch(dialogs, /externalAllowed\(allowed\(\)/)
  assert.match(dialogs, /if \(priv\) privateAllow = next\s+else \{ allow = next; try \{ writeFileAtomic/)
})

// sec-2-02 (round 3): a Private tab's favicons are not cached or persisted (favicons.json).
test('faviconUpdated does not remember or read the cache for a Private tab', () => {
  assert.match(web, /if \(data && !priv\) favRemember\(origin, data\)/)
  assert.match(web, /data \?\? \(priv \? undefined : favCache\(\)\.get\(origin\)\)/)
})
