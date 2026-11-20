import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createActClient, validOp, type ActChild } from './actProc'

function fake() {
  const written: string[] = []
  let line: (s: string) => void = () => {}
  let exit: () => void = () => {}
  let killed = 0
  const child: ActChild = { write: (l) => { written.push(l) }, onLine: (cb) => { line = cb }, onExit: (cb) => { exit = cb }, kill: () => { killed++ } }
  const timers: (() => void)[] = []
  const client = createActClient({ spawn: async () => child, setTimer: (fn) => { timers.push(fn); return timers.length }, clearTimer: () => {} })
  return { client, written, reply: (o: unknown) => line(JSON.stringify(o)), raw: (s: string) => line(s), exit: () => exit(), timers, killed: () => killed }
}
const tick = () => new Promise((r) => setImmediate(r))

test('request and response, matched by id', async () => {
  const f = fake()
  const p = f.client.request({ op: 'trusted' })
  await tick()
  assert.deepEqual(JSON.parse(f.written[0]!), { id: 1, op: 'trusted' })
  f.reply({ id: 1, ok: true, trusted: false })
  assert.deepEqual(await p, { ok: true, trusted: false })
})

test('apps are filtered to valid name and bundle id; junk lines are ignored', async () => {
  const f = fake()
  const p = f.client.request({ op: 'apps' })
  await tick()
  f.raw('not json'); f.raw('[1]'); f.reply({ id: 99, ok: true })
  f.reply({ id: 1, ok: true, apps: [{ name: 'Calendar', bundleId: 'com.apple.iCal' }, { name: '', bundleId: 'a.b' }, { name: 'X', bundleId: '../etc' }, { name: 5, bundleId: 'a.b' }, null] })
  assert.deepEqual((await p).apps, [{ name: 'Calendar', bundleId: 'com.apple.iCal' }])
})

test('timeout resolves ok:false', async () => {
  const f = fake()
  const p = f.client.request({ op: 'apps' })
  await tick()
  f.timers[0]!()
  assert.deepEqual(await p, { ok: false, error: 'timeout' })
})

test('exit fails pending requests; spawn failure resolves ok:false', async () => {
  const f = fake()
  const p = f.client.request({ op: 'apps' })
  await tick()
  f.exit()
  assert.deepEqual(await p, { ok: false, error: 'exit' })
  const bad = createActClient({ spawn: async () => { throw new Error('no') } })
  assert.deepEqual(await bad.request({ op: 'trusted' }), { ok: false, error: 'spawn' })
})

test('invalid ops are refused without writing to stdin', async () => {
  const f = fake()
  const bad = [{ op: 'shell', command: 'id' }, { op: 'media', key: 'launch' }, { op: 'window', position: 'sideways' }, { op: 'open', bundleId: '/Applications/X.app' },
    { op: 'open', bundleId: 'a b' }, { op: 'open', bundleId: '-a' }, { op: 'media', key: 'mute', extra: 1 }, { op: 'apps', x: 1 }, null, 'apps',
    // the shared helper also serves Dictate anywhere; this client must never reach those ops
    { op: 'capture' }, { op: 'paste', text: 'x' }, { op: 'copy', text: 'x' }, { op: 'paste' }, { op: 'open', bundleId: 'com.apple.iCal', text: 'x' }]
  for (const o of bad) assert.deepEqual(await f.client.request(o as never), { ok: false, error: 'refused' })
  assert.deepEqual(f.written, [])
  assert.equal(validOp({ op: 'open', bundleId: 'com.apple.iCal' }), true)
  assert.equal(validOp({ op: 'window', position: 'next-display' }), true)
})

test('close kills the child and fails pending', async () => {
  const f = fake()
  const p = f.client.request({ op: 'apps' })
  await tick()
  f.client.close()
  assert.deepEqual(await p, { ok: false, error: 'closed' })
  assert.equal(f.killed(), 1)
})
