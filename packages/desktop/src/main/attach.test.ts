import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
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
/** The answers under way, by path: the event stream, and with `slow` the first request after it. */
const open = new Map<string, ServerResponse>()
let slow = false
const program: Server = createServer((q, s) => {
  const u = new URL(q.url!, 'http://x')
  if (u.pathname === '/favicon.ico' && !q.headers.authorization) return void s.writeHead(404).end() // another copy of Tabs on this computer looks for a new web server's icon
  got.push({ path: u.pathname, key: q.headers.authorization })
  open.set(u.pathname, s)
  if (u.pathname === '/events' && reply === own) return void s.writeHead(200, { 'content-type': 'text/event-stream' }).write(': hello\n\n') // stays open, as the real one does
  if (u.pathname === '/api/approvals' && slow) return
  s.end(u.pathname === '/health' ? reply(u.searchParams.get('proof') ?? '') : '{}')
})
const listen = (p: number) => new Promise<void>((r) => program.listen(p, '127.0.0.1', r))
await listen(0)
const port = (program.address() as AddressInfo).port
const close = () => new Promise<void>((r) => { program.closeAllConnections(); program.close(() => r()) })

Object.assign(process.env, { PORT: String(port), HOME: home, BOATHOUSE_DATA_ROOT: root, BOATHOUSE_E2E: '' }) // remote.ts reads PORT once, when it loads
const app = { isPackaged: false, getAppPath: () => home, getPath: () => home, on() {} }
const electron = { app, net: { online: true }, powerMonitor: { on() {} }, Notification: class {}, BrowserWindow: class {}, Menu: {}, dialog: {}, shell: {}, clipboard: {}, ipcMain: {}, nativeTheme: {}, session: {}, screen: {}, nativeImage: {}, globalShortcut: {}, safeStorage: {} }
mock.module('electron', { defaultExport: electron, namedExports: electron })
type Desktop = typeof import('./server')
/** A fresh copy of the module: its state is per app run. */
const openApp = async (run: string): Promise<Desktop> => (await import(`./server?run=${run}`)) as Desktop
after(async () => {
  if (program.listening) await close()
  for (const d of [root, home]) rmSync(d, { recursive: true, force: true })
})
const here = `(?: \\(\\w+, process ${process.pid}\\))?` // named when lsof or ss is there to ask

test("the stand-in leaves out another app's look for an icon, and only while that carries no key", async () => {
  const icon = `http://127.0.0.1:${port}/favicon.ico`
  await fetch(icon)
  assert.deepEqual(got, [])
  await fetch(icon, { headers: { authorization: 'Bearer x' } })
  assert.deepEqual(got, [{ path: '/favicon.ico', key: 'Bearer x' }])
  got = []
})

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

const until = async (what: string, ok: () => boolean, ms = 15_000) => { for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) assert.fail(`not in time: ${what}`) }
const noted = (code: number) => { try { return readFileSync(join(root, 'logs/errors.jsonl'), 'utf8').includes(`server exited (code ${code})`) } catch { return false } }
const keyed = () => got.filter((g) => g.key)

test('before the first connection, a server that ends while another program has the port is noted in the log folder, not sent to that program', async () => {
  got = []
  reply = html
  reportServerExit(1)
  await until('the log line', () => noted(1))
  assert.deepEqual(got.filter((g) => g.path !== '/health' || g.key), [], 'it was asked who it is at most')
})

test('after it has connected, a program that takes the place of the server never gets the key; the owner is told, and the real server is connected to again', { timeout: 60_000 }, async (t) => {
  const desktop = await import('./server') // the copy that crashes.ts and events.ts use
  const { startEvents } = await import('./events')
  const { lifecycle } = await import('./state')
  t.after(async () => { lifecycle.isQuitting = true; program.closeAllConnections(); await new Promise((r) => setTimeout(r, 4000)); lifecycle.isQuitting = false }) // ends the event loop
  const told: string[] = []
  let sent: typeof got = []
  desktop.setPortTakenPrompt(async (why) => { told.push(why); sent = got; got = []; reply = own; slow = true; return true })
  got = []
  reply = own
  await desktop.ensureServer()
  startEvents(() => {})
  await until('the event stream', () => keyed().some((g) => g.path === '/events'))
  assert.equal(await desktop.localToken(), owner)
  assert.equal(desktop.serverToken(), owner)

  await close() // the server ends, and a web project gets its port
  got = []
  reply = html
  await new Promise((r) => setTimeout(r, 50)) // another process takes longer than this to start and listen. One that has the port within a ms or so can get what the app had just sent
  await listen(port)
  assert.throws(() => desktop.serverToken(), /Not connected/)
  await assert.rejects(desktop.localToken(), /own server is not running/)
  reportServerExit(2)
  await until('the log line', () => noted(2))
  await until('the question', () => told.length > 0)
  assert.deepEqual([...new Set(sent.map((g) => `${g.path} ${g.key}`))], ['/health undefined'], 'it was asked who it is, and nothing else')
  assert.match(told[0]!, new RegExp(`^Another program${here} is using port ${port}`))

  await until('the event stream again', () => keyed().some((g) => g.path === '/events'))
  assert.equal(desktop.serverToken(), owner)
  assert.equal(told.length, 1)

  // It ends again while the app is still reading what it needs after connecting.
  await until('the first request after it', () => keyed().some((g) => g.path === '/api/approvals'))
  got = []
  reply = html
  open.get('/events')!.destroy()
  await new Promise((r) => setTimeout(r, 200))
  open.get('/api/approvals')!.destroy()
  await new Promise((r) => setTimeout(r, 300))
  assert.deepEqual(keyed(), [])
})

test('Stop all and Resume reach a server that is there while the event stream to it is not open; a program in its place gets neither', async () => {
  const desktop = await import('./server'), { resume, stopAll } = await import('./control')
  desktop.streamOpen(false) // it can take seconds to open again, and it stays closed while the owner is asked about the port
  got = []
  slow = false
  reply = own
  await stopAll()
  await resume()
  assert.deepEqual(keyed().map((g) => `${g.path} ${g.key}`), [`/api/stop-all Bearer ${owner}`, `/api/resume Bearer ${owner}`])
  got = []
  reply = html
  await assert.rejects(stopAll(), /did not confirm/)
  assert.deepEqual([...new Set(got.map((g) => `${g.path} ${g.key}`))], ['/health undefined'])
})

test('static: serverToken() is for the event stream; everything else asks with checkedToken(), which works while the stream is away', () => {
  const uses = readdirSync(import.meta.dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !['server.ts', 'events.ts'].includes(f) && /\bserverToken\b/.test(readFileSync(join(import.meta.dirname, f), 'utf8')))
  assert.deepEqual(uses, [])
})

test("a home server that is reached at this computer's own address (a tunnel) is let through to the window; one that is elsewhere changes nothing", async (t) => {
  const saved = join(root, 'settings.json'), home = (url: string) => writeFileSync(saved, JSON.stringify({ remoteServer: { url, token: 'h'.repeat(64) } }))
  t.after(() => rmSync(saved, { force: true }))
  reply = () => said({ dataRootId: dataRootId('/elsewhere') })
  home(`http://127.0.0.1:${port}`)
  assert.equal(await (await openApp('tunnel')).windowMayAsk(), true)
  home('https://home.example')
  const far = await openApp('far')
  assert.equal(await far.windowMayAsk(), false)
  reply = own
  assert.equal(await far.windowMayAsk(), true)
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
