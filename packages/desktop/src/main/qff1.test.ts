import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// These two files import electron, so they are read as text (as certErrorGuard.test.ts does).
const dir = fileURLToPath(new URL('.', import.meta.url))
const src = (...p: string[]) => readFileSync(join(dir, ...p), 'utf8')

test('sec-5-02: the join dialog ticks "run commands and access files" only for servers that may do that already, never by host name', () => {
  const s = src('pairing.ts')
  assert.deepEqual(s.match(/checkboxChecked: .*? \}\)/g), ['checkboxChecked: nodes.every((_, i) => now[i]) })'], 'the tick is what the owner allowed before (joinAgain.test.ts), not computed from the addresses')
  assert.ok(!/endsWith\('\.ts\.net'\)/.test(s), 'a .ts.net name proves nothing: anyone can publish a Funnel host under it')
})

test('sec-5-15: the update feed and the build publish config name the repo the releases page names', () => {
  const releases = /github\.com\/natejly\/(\w+)\/releases/.exec(src('updaterLogic.ts'))![1]
  assert.equal(releases, 'tabs')
  assert.match(src('updater.ts'), new RegExp(`owner: 'natejly', repo: '${releases}'`))
  assert.match(readFileSync(join(dir, '..', '..', 'electron-builder.config.mjs'), 'utf8'), new RegExp(`owner: 'natejly', repo: '${releases}'`))
})
