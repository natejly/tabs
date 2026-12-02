import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deniedPath } from '../../../daemon/src/deny'
import { libraryPath, resolveInRoot, scopeOf, segmentsOf } from '../main/htmlScope'
import { PAGE_CSP, isPageUrl, needsCsp, parsePageUrl, typeOf } from '../shared/htmlPage'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'htmlscope-')))
const home = join(tmp, 'home'), data = join(home, '.boathouse'), site = join(home, 'site'), outside = join(tmp, 'outside')
for (const d of [data, join(site, 'sub'), join(site, '.git'), outside, join(home, '.ssh')]) mkdirSync(d, { recursive: true })
writeFileSync(join(site, 'index.html'), '<p>hi</p>'); writeFileSync(join(site, 'style.css'), 'p{}'); writeFileSync(join(site, 'sub', 'a.png'), 'x')
writeFileSync(join(site, '.git', 'config'), 'secret'); writeFileSync(join(site, '.env'), 'KEY=1'); writeFileSync(join(outside, 'secret.txt'), 's')
writeFileSync(join(data, 'settings.json'), '{}'); writeFileSync(join(home, '.ssh', 'id_rsa'), 'k')
symlinkSync(outside, join(site, 'linkdir')); symlinkSync(join(outside, 'secret.txt'), join(site, 'link.txt')); symlinkSync(join(data, 'settings.json'), join(site, 'data.json')); symlinkSync(join(site, 'style.css'), join(site, 'inner.css'))
const denied = (p: string) => deniedPath(p, { home, dataRoot: data })
const at = (p: string) => resolveInRoot(site, p, denied)

test('serves files inside the folder, and index.html for a folder', () => {
  assert.equal(at('/style.css'), join(site, 'style.css'))
  assert.equal(at('/sub/a.png'), join(site, 'sub', 'a.png'))
  assert.equal(at('/'), join(site, 'index.html'))
  assert.equal(at('/inner.css'), join(site, 'style.css')) // a symlink that stays inside
})
test('refuses traversal in every spelling', () => {
  for (const p of ['/../outside/secret.txt', '/sub/../../outside/secret.txt', '/%2e%2e/outside/secret.txt', '/%2E%2E%2Foutside%2Fsecret.txt', '/..%2foutside/secret.txt', '/sub\\..\\..\\x', '/a%00.css', '/%']) assert.equal(at(p), null, p)
  assert.equal(segmentsOf('/a/../b'), null)
})
test('refuses symlinks that leave the folder', () => {
  assert.equal(at('/link.txt'), null)
  assert.equal(at('/linkdir/secret.txt'), null)
})
test('refuses the deny list: the data folder (even by symlink), keys, .env, .git', () => {
  assert.equal(at('/data.json'), null)
  assert.equal(at('/.env'), null)
  assert.equal(at('/.git/config'), null)
  assert.equal(resolveInRoot(join(home, '.ssh'), '/id_rsa', denied), null)
  assert.equal(scopeOf(join(data, 'settings.json'), denied), null) // an entry file in the data folder
  assert.equal(scopeOf(join(home, '.ssh', 'id_rsa'), denied), null)
  assert.equal(scopeOf(join(site, 'data.json'), denied), null) // an entry that is a symlink into it
})
test('scopeOf: a file in a normal folder; not a folder, not a missing file, not the home folder itself', () => {
  assert.deepEqual(scopeOf(join(site, 'index.html'), denied), { root: site, entry: join(site, 'index.html') })
  assert.equal(scopeOf(site, denied), null)
  assert.equal(scopeOf(join(site, 'nope.html'), denied), null)
  writeFileSync(join(home, 'top.html'), 'x')
  assert.equal(scopeOf(join(home, 'top.html'), () => false, home), null, 'home itself is never a root')
})
test('Library paths stay inside the entry folder', () => {
  assert.equal(libraryPath('shares', '/style.css'), 'shares/style.css')
  assert.equal(libraryPath('', '/img/a.png'), 'img/a.png')
  assert.equal(libraryPath('shares', '/../other.css'), null)
  assert.equal(libraryPath('shares', '/%2e%2e/other.css'), null)
  assert.equal(libraryPath('shares', '/'), null)
})
test('page urls are matched on the raw string', () => {
  const t = 'a'.repeat(32)
  assert.deepEqual(parsePageUrl(`tabspage://${t}/x/y.css?v=1`), { token: t, path: '/x/y.css' })
  assert.equal(isPageUrl(`tabspage://${t}`), true)
  for (const u of [`tabspage://${t.toUpperCase()}/`, `tabspage://${t}.evil.com/`, 'tabspage://short/', `tabspage://user@${t}/`, `file:///${t}`, `canvas://c/${t}`]) assert.equal(isPageUrl(u), false, u)
})
test('content types and the policy', () => {
  assert.equal(typeOf('a.CSS'), 'text/css; charset=utf-8')
  assert.equal(typeOf('x.unknown'), 'application/octet-stream')
  assert.equal(needsCsp('p.html'), true); assert.equal(needsCsp('p.svg'), true); assert.equal(needsCsp('p.png'), false)
  assert.match(PAGE_CSP, /connect-src 'self'/); assert.doesNotMatch(PAGE_CSP, /connect-src[^;]*https/); assert.match(PAGE_CSP, /img-src 'self' data: blob:;/)
})
