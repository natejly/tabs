import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BROWSER_SOURCES } from './browsersources.js'
import { APP_PROFILES, HOME_SECRETS, HOME_SECRETS_CODING_ONLY } from './secretPaths.js'

const all = [...HOME_SECRETS, ...HOME_SECRETS_CODING_ONLY]
const within = (p: string, d: string) => p === d || p.startsWith(`${d}/`)

test('every entry is a plain home-relative path, listed once, and none sits inside another', () => {
  for (const p of all) assert.match(p, /^[^/~$\\][^\\]*[^/\\]$/, p)
  for (const p of all) assert.ok(!p.split('/').includes('..'), p)
  assert.deepEqual(all.filter((p) => all.filter((d) => within(p, d)).length !== 1), [])
})

test('any package can load the list: no imports', () => {
  assert.doesNotMatch(readFileSync(new URL('./secretPaths.ts', import.meta.url), 'utf8'), /^\s*import\b|\brequire\(/m)
})

test("the app's own profile is on it under every name, for Linux and macOS", () => {
  for (const n of ['Boathouse', 'Tabs', 'boathouse-desktop', '@boathouse', '@grokbot', 'grokbot', 'Grok Bot']) for (const p of [`.config/${n}`, `Library/Application Support/${n}`]) {
    assert.ok(APP_PROFILES.includes(p) && HOME_SECRETS.includes(p), p)
  }
})

test('every browser the app can import from is on it, wherever it keeps its profiles', () => {
  for (const b of BROWSER_SOURCES) for (const p of [`Library/${b.lib.join('/')}`, ...(b.linux?.roots ?? [])]) assert.ok(HOME_SECRETS.some((d) => within(p, d)), `${b.id}: ${p}`)
})
