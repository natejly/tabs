import assert from 'node:assert/strict'
import test from 'node:test'
import { AddSource, hooks, netHooks, parseProbe, restBackend, SessionCaps, sshRun, type Fetch, type Source } from './sources.js'

const ssh: Source = { id: 's1', kind: 'ssh', name: 'Mini', host: 'mini.local', user: 'me', createdAt: 0 }

test('connection test reads node, npm and SDK tools', () => {
  const ok = parseProbe('ssh=ok\nnode=v22.12.0\nnpm=10.9.0\nxcode=xcrun version 70.\nsimctl=yes\nidb=1.1.8\n')
  assert.ok(ok.checks.every((c) => c.ok))
  const old = parseProbe('ssh=ok\nnode=v20.1.0\nnpm=\nsimctl=\nidb=\n')
  assert.deepEqual(old.checks.map((c) => c.ok), [true, false, false, false, false])
})

test('ssh run quotes every argument, keeps binary output, and refuses other tools', async () => {
  let argv: string[] = []
  hooks.ssh = async (a) => { argv = a; return { code: 0, stdout: Buffer.from([0x89, 0x50, 0xff]), stderr: '' } }
  const out = await sshRun(ssh)('xcrun', ['simctl', 'io', 'A; rm -rf /', 'screenshot'])
  assert.deepEqual([...out], [0x89, 0x50, 0xff])
  assert.match(argv.at(-1)!, /'A; rm -rf \/'/)
  assert.ok(argv.includes('--') && argv.indexOf('--') < argv.indexOf('mini.local'))
  await assert.rejects(sshRun(ssh)('rm', ['-rf', '/']), /Not a device tool/)
  hooks.ssh = async () => ({ code: 127, stdout: Buffer.alloc(0), stderr: 'sh: idb: command not found' })
  await assert.rejects(sshRun(ssh)('idb', []), /ENOENT/)
  delete hooks.ssh
})

test('session, idle and concurrent caps', async () => {
  let t = 0; const ended: string[] = []
  const c = new SessionCaps(() => t), caps = { sessionMinutes: 30, idleMinutes: 10, maxSessions: 2 }
  c.start('a', 'd1', caps, async () => void ended.push('d1')); c.start('a', 'd2', caps, async () => void ended.push('d2'))
  assert.throws(() => c.start('a', 'd3', caps, async () => undefined), /2 open devices/)
  c.start('b', 'x', caps, async () => undefined) // another source has its own count
  t = 11 * 60_000; c.touch('a', 'd2')
  assert.deepEqual(await c.sweep(), ['a\0d1', 'b\0x']) // idle
  t = 31 * 60_000
  assert.deepEqual(await c.sweep(), ['a\0d2']) // session cap even though d2 was touched
  assert.deepEqual(ended, ['d1', 'd2']); c.drop('a', 'd2')
})

test('cloud source lists, starts under the cap and sends input', async () => {
  const calls: string[] = []
  netHooks.fetch = (async (u, i) => { calls.push(`${i?.method ?? 'GET'} ${u} ${i?.headers?.authorization ?? ''}`); return { ok: true, status: 200, json: async () => [{ id: 'p1', name: 'Pixel-less', os: 'iOS 18', physical: true }], arrayBuffer: async () => new ArrayBuffer(0) } }) as Fetch
  const b = restBackend({ id: 'c1', kind: 'cloud', name: 'Cloud', apiUrl: 'https://x.test/api/', maxSessions: 1, createdAt: 0 }, 'tok', new SessionCaps())
  assert.equal((await b.list())[0]!.name, 'Pixel-less (phone)')
  await b.boot('p1'); await assert.rejects(b.boot('p2'), /1 open device/)
  await b.tap('p1', 0.5, 0.5); await assert.rejects(b.tap('p1', 2, 0), /fractions/)
  assert.ok(calls.includes('POST https://x.test/api/devices/p1/input Bearer tok'))
  await assert.rejects(b.accessibility('p1'), /Not available/)
  delete netHooks.fetch
})

test('adding a source validates hosts, urls and the 1-115 minute cap', () => {
  assert.ok(AddSource.safeParse({ kind: 'ssh', name: 'm', host: 'mini.local' }).success)
  assert.ok(!AddSource.safeParse({ kind: 'ssh', name: 'm', host: '-oProxyCommand=x' }).success)
  assert.ok(!AddSource.safeParse({ kind: 'cloud', name: 'c', apiUrl: 'http://evil.test' }).success)
  assert.ok(!AddSource.safeParse({ kind: 'cloud', name: 'c', apiUrl: 'https://a.test', sessionMinutes: 116 }).success)
  assert.equal((AddSource.parse({ kind: 'pool', name: 'p', apiUrl: 'http://localhost:9' }) as { maxSessions: number }).maxSessions, 2)
})
