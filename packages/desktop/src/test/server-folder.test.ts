import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { dataRootId, FOLDER_FILE, readFolderChoice } from '@tabs/protocol/dataroot'

// The app's server supervisor (main/server.ts) against real servers on a throwaway data folder: another server may already have the folder.
const desktopDir = fileURLToPath(new URL('../..', import.meta.url))
const serverDir = join(desktopDir, '../server')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const freePort = (): Promise<number> => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
const until = async (what: string, f: () => boolean | Promise<boolean>, ms = 40_000): Promise<void> => { for (const end = Date.now() + ms; !(await f()); await sleep(100)) if (Date.now() > end) throw new Error(`timed out: ${what}`) }

const port = await freePort()
const home = mkdtempSync(join(tmpdir(), 'desk-lock-home-'))
Object.assign(process.env, { PORT: String(port), HOME: home, TABS_FAKE_PROVIDER: '1', TABS_NO_DAEMON: '1', TABS_E2E: '' }) // remote.ts reads PORT once, when it loads
delete process.env.TSX_TSCONFIG_PATH // this package's, which the server would inherit
const app = { isPackaged: false, getAppPath: () => desktopDir, getPath: () => home, on() {} }
mock.module('electron', { defaultExport: { app }, namedExports: { app } })

const { folderInUse, isServerCommand, silentSince } = await import('../main/logic')
test('what the owner is told when another server has the folder', () => {
  assert.equal(folderInUse({ pid: 7, port: 4100 }, 4000, 0), 'Another Tabs server (process 7, port 4100) is already using this data folder. Quit it, then open Tabs again.')
  assert.equal(folderInUse({ pid: 7, port: 4000 }, 4000, 59_000), null, 'it may still be starting')
  assert.match(folderInUse({ pid: 7, port: 4000 }, 4000, 61_000)!, /^Another Tabs server \(process 7, port 4000\) is using this data folder but does not answer/)
  assert.equal(folderInUse(undefined, 4000, 0), null)
  assert.match(folderInUse(undefined, 4000, 61_000)!, /^Another Tabs server is using/, 'nobody named')
})
test('a server that upgraded its database for a long time still gets its minute to come up', () => {
  const other = { pid: 7, port: 4000 }
  let since = 1000
  for (let now = 1000; now <= 81_000; now += 400) {
    since = silentSince(since, true, now)
    assert.equal(folderInUse(other, 4000, now - since), null, 'upgrading')
  }
  since = silentSince(since, false, 81_400)
  assert.equal(folderInUse(other, 4000, 81_400 - since), null, 'the upgrade is over, it is about to listen')
  assert.match(folderInUse(other, 4000, 142_000 - silentSince(since, false, 142_000))!, /does not answer/)
  assert.equal(silentSince(0, true, 5000), 0, 'no other server')
})
test('the background service of a checkout counts as a server, its daemon does not', () => {
  assert.equal(isServerCommand('/usr/bin/node --import tsx /code/tabs/packages/server/src/main.ts'), true)
  assert.equal(isServerCommand('/usr/bin/node --import file:///x/loader.mjs /code/tabs/packages/daemon/src/main.ts'), false)
})

let root = ''
let n = 0
type Server = typeof import('../main/server')
let desktop: Server | undefined
/** A fresh copy of the module: its state is per app run. */
const openApp = async (): Promise<Server> => (desktop = (await import(`../main/server?run=${++n}`)) as Server)
const kids: ChildProcess[] = []
function other(p: number): ChildProcess {
  const c = spawn('node', ['--import', join(desktopDir, 'e2e/dieWithParent.mjs'), '--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', env: { ...process.env, PORT: String(p), TABS_DATA_ROOT: root } })
  kids.push(c)
  return c
}
const answers = async (p: number): Promise<boolean> => { try { return (await fetch(`http://127.0.0.1:${p}/health`)).ok } catch { return false } }
const gone = (c: ChildProcess) => new Promise<void>((r) => { if (c.exitCode !== null || c.signalCode !== null) r(); else c.once('exit', () => r()) })
const note = () => JSON.parse(readFileSync(join(root, 'server.lock.json'), 'utf8')) as { pid: number; port: number }
const started = () => Number(readFileSync(join(root, 'server.pid'), 'utf8'))
const serverExits = () => (existsSync(join(root, 'logs/errors.jsonl')) ? readFileSync(join(root, 'logs/errors.jsonl'), 'utf8') : '').split('\n').filter((l) => l.includes('server exited'))

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'desk-lock-')); process.env.TABS_DATA_ROOT = root })
afterEach(async () => {
  desktop?.stopSpawnedServer()
  for (const c of kids.splice(0)) { c.kill('SIGKILL'); await gone(c) }
  await until('the servers to stop', async () => !(await answers(port)))
  await until('the folder to be free', () => !existsSync(join(root, 'server.pid')) || (() => { try { process.kill(started(), 0); return false } catch { return true } })())
  rmSync(root, { recursive: true, force: true })
})
after(() => rmSync(home, { recursive: true, force: true }))

test('a server that is still starting on this folder is waited for, not joined by a second one', { timeout: 90_000 }, async () => {
  const c = other(port)
  await until('the other server to take the folder', () => existsSync(join(root, 'server.lock.json')))
  await (await openApp()).ensureServer()
  assert.equal(note().pid, c.pid)
  assert.equal(existsSync(join(root, 'server.pid')), false, 'the app started none of its own')
})

test('files left by a crash that name a process which is gone, or an unrelated one, do not delay the start', { timeout: 90_000 }, async () => {
  const c = other(port)
  await until('the first server', () => answers(port))
  c.kill('SIGKILL')
  await gone(c)
  assert.equal(note().pid, c.pid, 'the note stays behind')
  for (const pid of [c.pid!, process.pid]) {
    for (const f of [['server.pid', String(pid)], ['server.lock.json', JSON.stringify({ pid, port })]] as const) writeFileSync(join(root, f[0]), f[1])
    const t = Date.now()
    await (await openApp()).ensureServer()
    assert.equal(note().pid, started(), 'the app started its own server')
    assert.ok(Date.now() - t < 9000, `took ${Date.now() - t} ms`) // under the 10 s it gives a server that does not answer
    const own = started()
    desktop!.stopSpawnedServer()
    await until('it to stop', () => { try { process.kill(own, 0); return false } catch { return true } })
  }
})

test('a number that now belongs to a Tabs server of another folder does not keep the app from starting', { timeout: 120_000 }, async () => {
  const elsewhere = mkdtempSync(join(tmpdir(), 'desk-lock-b-'))
  try {
    const p = await freePort()
    const mine = root
    root = elsewhere
    const c = other(p)
    root = mine
    await until('the unrelated server', () => answers(p))
    writeFileSync(join(root, 'server.pid'), String(c.pid))
    writeFileSync(join(root, 'server.lock.json'), JSON.stringify({ pid: c.pid, port }))
    await (await openApp()).ensureServer()
    assert.equal(note().pid, started())
    assert.notEqual(started(), c.pid)
  } finally {
    for (const c of kids.splice(0)) { c.kill('SIGKILL'); await gone(c) }
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a server on another port has the folder: the owner is told which one, and it is not counted as a crash', { timeout: 90_000 }, async () => {
  const p = await freePort()
  const c = other(p)
  await until('the other server', () => answers(p))
  await assert.rejects((await openApp()).ensureServer(), new RegExp(`process ${c.pid}, port ${p}\\) is already using this data folder`))
  assert.deepEqual(serverExits(), [])
  // It goes away: the app's own server takes over.
  c.kill('SIGTERM')
  await until('the app to start its own', () => answers(port))
  assert.equal(note().port, port)
})

test('the app opened again while its last server is still stopping', { timeout: 90_000 }, async () => {
  const c = other(port)
  await until('the first server', () => answers(port))
  c.kill('SIGSTOP') // it hangs: holds the folder and the port, and answers nothing
  const app = await openApp()
  const ready = app.ensureServer()
  await sleep(18_000) // longer than one try of ours (10 s of waiting, then 5 s inside the new server)
  assert.equal(c.exitCode, null)
  c.kill('SIGKILL')
  await ready
  assert.equal(note().pid, started())
  assert.deepEqual(serverExits(), [], 'a try that found the folder in use is not a crash')
})

test('when the background service takes the folder after a crash, the app uses that server instead of respawning for ever', { timeout: 120_000 }, async () => {
  await (await openApp()).ensureServer()
  const own = started()
  const service = other(port) // waits for the folder, as a service that is started again does
  await sleep(1500)
  process.kill(own, 'SIGKILL')
  await until('the app to try its own again', () => { try { return started() !== own } catch { return false } }) // 1 s after the crash
  await until('the service to have it', () => { try { return note().pid === service.pid } catch { return false } })
  await until('the service to answer', () => answers(port))
  await until('that try to be over', () => !existsSync(join(root, 'server.pid'))) // 5 s after it has started, which takes longer on a busy machine
  await sleep(4000) // a second try would come within 2 s
  assert.equal(note().pid, service.pid)
  assert.equal(service.exitCode, null)
  assert.equal(existsSync(join(root, 'server.pid')), false, 'the app keeps none of its own')
  assert.equal(serverExits().length, 1, 'only the crash itself is reported')
})

/** The folder the server that answers has open. */
const used = async () => ((await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as { dataRootId: string }).dataRootId
const quit = async () => { desktop!.stopSpawnedServer(); await desktop!.serverGone(); assert.equal(await answers(port), false, 'gone means gone: the next launch cannot attach to it') }

test('the app uses the folder its new server opened, also after that server crashes, and the earlier one when it could not be opened', { timeout: 150_000 }, async () => {
  const own = root = join(home, '.boathouse'), other = join(home, 'Restored')
  const ask = () => writeFileSync(join(home, FOLDER_FILE), JSON.stringify({ next: { root: other, seq: 0 } }))
  delete process.env.TABS_DATA_ROOT // as an installed app runs
  try {
    await (await openApp()).ensureServer()
    await quit()
    cpSync(own, other, { recursive: true, filter: (f) => !/server\.(lock|pid)/.test(f) })
    writeFileSync(join(other, 'server.json'), JSON.stringify({ token: 'r'.repeat(64) }))
    ask()
    const app = await openApp()
    await app.ensureServer()
    assert.equal(await used(), dataRootId(other))
    assert.equal(app.serverToken(), 'r'.repeat(64), 'and signs in with that folder\'s token')
    assert.match(readFileSync(join(other, 'logs/server.log'), 'utf8'), /listening on .*Restored/, 'its log is where the app and its size limit look for it')
    assert.doesNotMatch(readFileSync(join(own, 'logs/server.log'), 'utf8'), /Restored\)/)
    assert.equal(Number(readFileSync(join(other, 'server.pid'), 'utf8')), JSON.parse(readFileSync(join(other, 'server.lock.json'), 'utf8')).pid)
    const pid = JSON.parse(readFileSync(join(other, 'server.lock.json'), 'utf8')).pid as number
    process.kill(pid, 'SIGKILL')
    await until('a new server', async () => (await answers(port)) && JSON.parse(readFileSync(join(other, 'server.lock.json'), 'utf8')).pid !== pid)
    assert.equal(await used(), dataRootId(other), 'the app started it with the same folder')
    await quit()
    for (const d of [own, other]) assert.equal(existsSync(join(d, 'server.pid')), false, `no process of it is left named in ${d}`)

    rmSync(join(other, 'backups'), { recursive: true, force: true }) // with a daily copy left, the start would restore that instead
    writeFileSync(join(other, 'server.db'), 'junk '.repeat(4000))
    await (await openApp()).ensureServer()
    assert.equal(await used(), dataRootId(own))
    assert.match(readFolderChoice(home).failed!.why, /damaged/)
    await quit()
  } finally { for (const f of [other, join(home, FOLDER_FILE)]) rmSync(f, { recursive: true, force: true }) }
})

test('a folder that has become read-only does not keep the app from starting, whether it was only asked for or already in use', { timeout: 150_000, skip: process.getuid?.() === 0 && 'root can write to a read-only folder' }, async () => {
  const own = root = join(home, '.boathouse'), other = join(home, 'Restored')
  const readOnly = (on: boolean) => { for (const f of [other, ...readdirSync(other, { recursive: true, encoding: 'utf8' }).map((x) => join(other, x))]) chmodSync(f, !on ? 0o700 : statSync(f).isDirectory() ? 0o500 : 0o400) }
  const log = () => readFileSync(join(own, 'logs/server.log'), 'utf8')
  delete process.env.TABS_DATA_ROOT
  try {
    await (await openApp()).ensureServer()
    await quit()
    cpSync(own, other, { recursive: true, filter: (f) => !/server\.(lock|pid)|\/logs$/.test(f) }) // as a restore leaves it
    for (const choice of [{ next: { root: other, seq: 0 } }, { root: other, before: [own] }]) {
      if ('root' in choice) { mkdirSync(join(other, 'logs')); writeFileSync(join(other, 'logs/server.log'), '') } // it had its log there until now
      writeFileSync(join(home, FOLDER_FILE), JSON.stringify(choice))
      rmSync(join(own, 'logs/server.log'), { force: true })
      readOnly(true)
      await (await openApp()).ensureServer()
      assert.equal(await used(), dataRootId(own))
      const now = readFolderChoice(home)
      assert.deepEqual([now.root, now.next, now.failed?.root], [undefined, undefined, other], 'the page says which folder it was')
      assert.match(log(), /could not open the data folder .*Restored/, 'and the log of that start is with the data that is open')
      assert.equal(started(), note().pid, 'so is the note of its process')
      await quit()
      readOnly(false)
    }
  } finally { if (existsSync(other)) readOnly(false); for (const f of [other, join(home, FOLDER_FILE)]) rmSync(f, { recursive: true, force: true }) }
})

test('a program that holds the port and answers nothing is named; once it is closed the app starts its server', { timeout: 90_000 }, async () => {
  let heard = ''
  const socks = new Set<Socket>()
  const mute = createServer((s) => { socks.add(s.on('data', (d) => { heard += d }).on('error', () => {})) })
  await new Promise<void>((r) => mute.listen(port, '127.0.0.1', r))
  const told: string[] = []
  const app = await openApp()
  app.setPortTakenPrompt(async (why) => {
    told.push(why)
    for (const s of socks) s.destroy()
    await new Promise((r) => mute.close(r))
    return true
  })
  await app.ensureServer()
  assert.equal(note().pid, started(), 'the app started its own server')
  assert.equal(told.length, 1)
  assert.match(told[0]!, new RegExp(`^Another program( \\(\\w+, process ${process.pid}\\))? is using port ${port}, which Tabs needs\\.`))
  assert.match(heard, /GET \/health\?proof=/)
  assert.doesNotMatch(heard, /authorization/i)
})
