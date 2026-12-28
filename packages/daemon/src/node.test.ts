import assert from 'node:assert/strict'
import { chmodSync, closeSync, copyFileSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { helperNode } from './node.js'

const real = realpathSync(process.execPath)
function bin(t: TestContext, script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'node-')), p = join(dir, 'node')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(p, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  return p
}
const good = (t: TestContext) => bin(t, `exec '${process.execPath}' "$@"`) // as a version manager's stand-in
const old = (t: TestContext) => bin(t, 'echo false') // what an older Node answers
const none = async () => undefined
/** As in the packaged app, whose own program is never the answer. */
const inApp = async (found: string[], shell: () => Promise<string | undefined> = none) => { const p = await helperNode(true, () => found, shell); return p && realpathSync(p) }

test('helperNode: under Node itself, that Node, at once', () => {
  assert.equal(helperNode(false, () => assert.fail('nothing to look for')), process.execPath)
})

test('helperNode: in the packaged app, the real program behind a Node on this computer', async (t) => {
  const link = join(mkdtempSync(join(tmpdir(), 'node-')), 'node')
  t.after(() => rmSync(dirname(link), { recursive: true, force: true }))
  symlinkSync(process.execPath, link)
  assert.equal(await inApp([link], async () => assert.fail('found already')), real)
  assert.equal(await inApp([good(t)]), real)
})

test('helperNode: one that is too old or does not run is passed over, for the next on PATH or the login shell\'s', async (t) => {
  const bad = [old(t), bin(t, 'echo "No version is set for command node" >&2; exit 126'), '/no/such/node']
  assert.equal(await inApp([...bad, good(t)]), real)
  const own = good(t)
  assert.equal(await inApp(bad, async () => own), real)
  assert.equal(await inApp(bad), undefined)
  assert.equal(await inApp(bad, async () => old(t)), undefined)
  assert.equal(await inApp([]), undefined)
})

test('helperNode: a Node whose start throws at once (made for another processor) is only passed over', { skip: process.platform !== 'linux' && 'ETXTBSY is Linux' }, async (t) => {
  const busy = join(mkdtempSync(join(tmpdir(), 'node-')), 'node')
  t.after(() => rmSync(dirname(busy), { recursive: true, force: true }))
  copyFileSync('/bin/true', busy); chmodSync(busy, 0o755)
  const fd = openSync(busy, 'r+') // open for writing: exec refuses it with an error Node throws instead of reporting
  try { assert.equal(await inApp([busy]), undefined); assert.equal(await inApp([busy, good(t)]), real) } finally { closeSync(fd) }
})

test('no daemon code starts a script with its own program: in the packaged app that opens a second Tabs', () => {
  const own = /(?<!\.)\b(spawn|spawnSync|execFile|execFileSync|fork)\(\s*process\.execPath/
  const src = import.meta.dirname
  for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((x) => /\.ts$/.test(x) && !/\.(test|chaos)\.ts$/.test(x))) assert.ok(!own.test(readFileSync(join(src, f), 'utf8')), f)
})
