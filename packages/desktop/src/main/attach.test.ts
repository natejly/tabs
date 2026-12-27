import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { healthProof } from '@boathouse/protocol/serverproof'
import { portTaken } from './logic'
import { claimOffers } from './pairback'
import { reportServerExit } from './crashes'

// The app sends the owner's access key only to a program on its port that has proved to be this data folder's own server.
const root = mkdtempSync(join(tmpdir(), 'attach-')), home = mkdtempSync(join(tmpdir(), 'attach-home-'))
const owner = 'o'.repeat(64), command = 'c'.repeat(64)
writeFileSync(join(root, 'server.json'), JSON.stringify({ token: owner }))
writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: command }))

const said = (o: object) => JSON.stringify({ ok: true, ...o })
const html = () => '<!doctype html><title>My site</title>'
const own = (nonce: string) => said({ dataRootId: dataRootId(root), proof: healthProof(command, port, nonce) })
let reply: (nonce: string) => string = html
/** Every request the program on the port got, with the key it carried. */
let got: { path: string; key: string | undefined }[] = []
const program: Server = createServer((q, s) => {
  const u = new URL(q.url!, 'http://x')
  got.push({ path: u.pathname, key: q.headers.authorization })
  s.end(u.pathname === '/health' ? reply(u.searchParams.get('proof') ?? '') : '{}')
})
const listen = (p: number) => new Promise<void>((r) => program.listen(p, '127.0.0.1', r))
await listen(0)
const port = (program.address() as AddressInfo).port
const close = () => new Promise<void>((r) => { program.closeAllConnections(); program.close(() => r()) })

Object.assign(process.env, { PORT: String(port), HOME: home, BOATHOUSE_DATA_ROOT: root, BOATHOUSE_E2E: '' }) // remote.ts reads PORT once, when it loads
const app = { isPackaged: false, getAppPath: () => home, getPath: () => home, on() {} }
mock.module('electron', { defaultExport: { app }, namedExports: { app } })
type Desktop = typeof import('./server')
/** A fresh copy of the module: its state is per app run. */
const openApp = async (run: string): Promise<Desktop> => (await import(`./server?run=${run}`)) as Desktop
after(async () => {
  if (program.listening) await close()
  for (const d of [root, home]) rmSync(d, { recursive: true, force: true })
})
const here = `(?: \\(\\w+, process ${process.pid}\\))?` // named when lsof or ss is there to ask

test('no other program on the port is connected to or given the key; the owner is told what it is, and Try again connects to the real server', { timeout: 90_000 }, async () => {
  const others: [name: string, answer: typeof reply, told: RegExp][] = [
    ['a web project', html, new RegExp(`^Another program${here} is using port ${port}, which Tabs needs\\. Close it, then try again\\.$`)],
    ['a program that says it is well', () => said({}), new RegExp(`^Another program${here} is using port`)],
    ['a server of another data folder', () => said({ dataRootId: dataRootId('/elsewhere') }), new RegExp(`^Port ${port} is held by another Tabs server using a different data folder\\. Quit it`)],
    ['a server that names this folder without a proof', () => said({ dataRootId: dataRootId(root) }), new RegExp(`^An older Tabs server.* is still running on port ${port}`)],
    ['one with a wrong proof', (n) => said({ dataRootId: dataRootId(root), proof: healthProof('x'.repeat(64), port, n) }), new RegExp(`^The Tabs server on port ${port}.* could not show that it belongs to this app`)],
  ]
  const told: string[] = [], desktop = await openApp('ask')
  desktop.setPortTakenPrompt(async (why) => {
    assert.throws(() => desktop.serverToken(), /Not connected/)
    told.push(why)
    reply = others[told.length]?.[1] ?? own
    return true
  })
  await desktop.ensureServer()
  others.forEach(([name, , what], i) => assert.match(told[i] ?? '', what, name))
  assert.equal(told.length, others.length)
  assert.deepEqual([...new Set(got.map((g) => `${g.path} ${g.key}`))], ['/health undefined'], 'they were asked who they are, and nothing else')
  assert.equal(desktop.serverToken(), owner)
})

test('Quit in that question ends the start with the same words', { timeout: 30_000 }, async () => {
  reply = html
  got = []
  const run = await openApp('quit')
  run.setPortTakenPrompt(async () => false)
  await assert.rejects(run.ensureServer(), new RegExp(`is using port ${port}`))
  assert.ok(got.length && got.every((g) => !g.key))
})

test("before the server has proved itself, and on a home server's run, nothing else sends the key to this computer's port either", async () => {
  const run = await openApp('home')
  const serving = { localUrl: `http://localhost:${port}`, localToken: run.localToken, fetch }
  got = []
  reply = html
  await assert.rejects(run.localToken(), /own server is not running/)
  assert.deepEqual(await claimOffers(serving), [])
  assert.ok(got.length && got.every((g) => g.path === '/health' && !g.key))
  reply = own
  await claimOffers(serving)
  assert.deepEqual(got.filter((g) => g.key).map((g) => [g.path, g.key]), [['/api/devices/pair/back/waiting', `Bearer ${owner}`]])
})

test('a server that ends while another program has the port is noted in the log folder, not sent to that program', async () => {
  got = []
  reply = html
  reportServerExit(1)
  for (let i = 0; i < 50 && !(() => { try { return readFileSync(join(root, 'logs/errors.jsonl'), 'utf8').includes('server exited (code 1)') } catch { return false } })(); i++) await new Promise((r) => setTimeout(r, 100))
  assert.match(readFileSync(join(root, 'logs/errors.jsonl'), 'utf8'), /server exited \(code 1\)/)
  assert.deepEqual(got, [])
})

test('the oldest servers say no more than any program: they are known by their process', { timeout: 30_000 }, async () => {
  await close()
  const old = spawn('node', ['-e', `require('node:http').createServer((q, s) => s.end('{"ok":true}')).listen(${port}, '127.0.0.1')`, 'src/main.ts'], { stdio: 'ignore' }) // its command line reads like a server's
  try {
    for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100))
    const run = await openApp('old')
    await assert.rejects(run.ensureServer(), new RegExp(`^Error: An older Tabs server \\(process ${old.pid}\\) is still running on port ${port}`))
  } finally { old.kill('SIGKILL') }
})

test('a program the system does not name', () => {
  assert.equal(portTaken(4000, 'stranger'), 'Another program is using port 4000, which Tabs needs. Close it, then try again.')
  assert.equal(portTaken(4000, 'silent', { pid: 7, name: 'My App' }), 'Another program (My App, process 7) is using port 4000, which Tabs needs. Close it, then try again.')
  assert.equal(portTaken(4000, 'other-folder', { pid: 7, name: 'node' }), 'Port 4000 is held by another Tabs server using a different data folder. Quit it (process 7), or free the port, then try again.')
})
