import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { helperNode } from './node.js'

const real = realpathSync(process.execPath)
function bin(t: TestContext, script: string): () => Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'node-')), p = join(dir, 'node')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(p, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  return async () => p
}

test('helperNode: under Node itself, that Node, at once', () => {
  assert.equal(helperNode(false, async () => assert.fail('nothing to look for')), process.execPath)
})

test('helperNode: in the packaged app, the real program behind the Node on this computer, never the app', async (t) => {
  assert.equal(realpathSync((await helperNode(true, bin(t, `exec '${process.execPath}' "$@"`)))!), real) // a version manager's stand-in
  const dir = mkdtempSync(join(tmpdir(), 'node-')), link = join(dir, 'node')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(process.execPath, link)
  assert.equal(realpathSync((await helperNode(true, async () => link))!), real)
})

test('helperNode: none when this computer has none, or one that is broken or too old', async (t) => {
  assert.equal(await helperNode(true, async () => undefined), undefined)
  assert.equal(await helperNode(true, async () => '/no/such/node'), undefined)
  assert.equal(await helperNode(true, bin(t, 'echo "No version is set for command node" >&2; exit 126')), undefined)
  assert.equal(await helperNode(true, bin(t, 'echo false')), undefined) // what an older Node answers
})

test('no daemon code starts a script with its own program: in the packaged app that opens a second Tabs', () => {
  const own = /(?<!\.)\b(spawn|spawnSync|execFile|execFileSync|fork)\(\s*process\.execPath/
  const src = import.meta.dirname
  for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((x) => /\.ts$/.test(x) && !/\.(test|chaos)\.ts$/.test(x))) assert.ok(!own.test(readFileSync(join(src, f), 'utf8')), f)
})
