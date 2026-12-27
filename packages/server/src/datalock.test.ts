import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { promisify } from 'node:util'
import { IN_USE_EXIT, LOCK_FILE, LOCK_NOTE, lockHolder } from '@boathouse/protocol/datalock'
import type { Entry } from '@boathouse/protocol'
import { ChaosServer, freePort, waitUntil } from './chaos/harness.js'
import { answers, boot, folder, serverDir, sleep, waited } from './datalock.helper.js'
import { inUseText, lockDataRoot } from './datalock.js'
import { listFiles } from './plugins/backup/engine.js'

/** What another process gets: SQLite knows its own process's locks without asking the system. */
async function fromAnotherProcess(root: string): Promise<{ inUse?: { by?: { pid: number; port: number } } }> {
  const code = `import { lockDataRoot } from './src/datalock.ts'; const l = await lockDataRoot(${JSON.stringify(root)}, 1, 0); console.log(JSON.stringify(l))`
  const { stdout } = await promisify(execFile)('node', ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: serverDir })
  return JSON.parse(stdout)
}

describe('the lock', () => {
  test('one holder; the next one gets it as soon as it is let go', async () => {
    const root = folder()
    const a = await lockDataRoot(root, 4321, 0)
    assert.equal(a.inUse, undefined)
    assert.deepEqual((await fromAnotherProcess(root)).inUse, { by: { pid: process.pid, port: 4321 } })
    const next = lockDataRoot(root, 4322)
    await sleep(300)
    a.release()
    const b = await next
    assert.equal(b.inUse, undefined)
    a.release() // twice changes nothing for the one that has it now
    assert.deepEqual(lockHolder(root), { pid: process.pid, port: 4322 })
    b.release()
    assert.deepEqual(fs.readdirSync(root), [LOCK_FILE], 'nothing else is left behind')
    assert.equal(fs.statSync(path.join(root, LOCK_FILE)).size, 0)
  })

  test('files left behind never lock anyone out: an empty or damaged lock file, a note that names a live process, a torn note', async () => {
    const root = folder()
    for (const [lock, note] of [['', { pid: process.pid, port: 4000 }], ['not a database, but long enough to be read as the header of one: '.repeat(20), { pid: 1, port: 4000 }], ['x', null]] as const) {
      fs.writeFileSync(path.join(root, LOCK_FILE), lock)
      fs.writeFileSync(path.join(root, LOCK_NOTE), note ? JSON.stringify(note) : '{"pid":12')
      const l = await lockDataRoot(root, 4001, 0)
      assert.equal(l.inUse, undefined)
      assert.deepEqual((await fromAnotherProcess(root)).inUse, { by: { pid: process.pid, port: 4001 } }, 'and it is really held')
      l.release()
    }
  })

  test('a folder that cannot be locked still starts, and :memory: needs no lock', async () => {
    const root = folder()
    fs.mkdirSync(path.join(root, LOCK_FILE))
    assert.equal((await lockDataRoot(root, 1, 0)).inUse, undefined)
    assert.equal((await lockDataRoot(':memory:', 1, 0)).inUse, undefined)
    assert.ok(!fs.existsSync(':memory:'))
  })

  test('a backup does not let go of it: reading the lock file in the server would', async () => {
    const root = folder()
    fs.writeFileSync(path.join(root, 'settings.json'), '{}')
    const l = await lockDataRoot(root, 1, 0)
    const files = listFiles(root, [])
    assert.deepEqual(files, ['settings.json'])
    for (const f of files) fs.readFileSync(path.join(root, f))
    assert.ok((await fromAnotherProcess(root)).inUse)
    l.release()
  })

  test('the message names the other server when it is known', () => {
    assert.match(inUseText('/data', { pid: 12, port: 4000 }), /^Another Tabs server \(process 12, port 4000\) is already using \/data, so this one did not start\. .*PORT and BOATHOUSE_DATA_ROOT/)
    assert.match(inUseText('/data'), /^Another Tabs server is already using \/data/)
  })
})

test('a second server on the same folder leaves without touching it; the first one gives its reply once', { timeout: 120_000 }, async () => {
  const home = folder()
  const script = path.join(home, 'script.json')
  fs.writeFileSync(script, JSON.stringify({ slow: { match: 'take your time', reply: 'Here is the one reply.', holdMs: 18_000 } }))
  const a = new ChaosServer({ fakeScript: script, env: { HOME: home } })
  try {
    await a.start()
    const root = path.join(a.root, 'data')
    const agentId = (await a.api('POST', '/api/agents', { name: 'Solo' })).body.id as string
    const status = async () => (await a.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((x) => x.id === agentId)?.status
    const replies = async () => (await a.api<{ entries: Entry[] }>('GET', `/api/agents/${agentId}/transcript?limit=500`)).body.entries.filter((e) => e.body.kind === 'assistant_text')
    await waitUntil(async () => (await status()) === 'idle' && (await replies()).length > 0, 20_000, 'the intro turn')
    const before = (await replies()).length
    assert.equal((await a.api('POST', '/api/sendPrompt', { agentId, messageId: 'one', text: 'take your time' })).status, 200)
    await waitUntil(async () => (await status()) !== 'idle', 10_000, 'the turn to start')
    await sleep(1000)

    const rows = () => {
      const db = new Database(path.join(root, 'server.db'), { readonly: true })
      try { return Object.fromEntries(['agents', 'tasks', 'messages', 'entries', 'approvals'].map((t) => [t, JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())])) } finally { db.close() }
    }
    const was = rows()
    await Promise.all([a.port, await freePort()].map(async (port) => { // `pnpm dev` while the app is open, and the same with a PORT of its own
      const b = boot(root, port, undefined, { BOATHOUSE_FAKE_SCRIPT: script })
      assert.equal(await b.exit, IN_USE_EXIT, b.out())
      assert.match(b.out(), new RegExp(`process ${a.pid}, port ${a.port}\\) is already using`))
    }))
    assert.notEqual(await status(), 'idle', 'the first one is still at it')
    assert.deepEqual(rows(), was, 'not one row changed')

    await waitUntil(async () => (await status()) === 'idle', 40_000, 'the reply')
    const said = (await replies()).slice(before).map((e) => (e.body as { text: string }).text)
    assert.deepEqual(said, ['Here is the one reply.'])
  } finally { await a.cleanup() }
})

test('after a crash the next server starts at once', { timeout: 90_000 }, async () => {
  const a = new ChaosServer({ env: { HOME: folder() } })
  try {
    await a.start()
    const old = a.pid
    await a.kill('SIGKILL')
    assert.equal(lockHolder(path.join(a.root, 'data'))?.pid, old, 'the files stay behind')
    a.log = ''
    await a.start()
    assert.doesNotMatch(a.log, waited)
    assert.equal(lockHolder(path.join(a.root, 'data'))?.pid, a.pid)
  } finally { await a.cleanup() }
})

test('after a power cut: the files as they were on disk while a server ran, and its number is taken again', { timeout: 90_000 }, async () => {
  const a = new ChaosServer({ env: { HOME: folder() } })
  try {
    await a.start()
    const copy = path.join(folder(), 'data')
    fs.cpSync(path.join(a.root, 'data'), copy, { recursive: true, filter: (f) => !fs.lstatSync(f).isSocket() })
    assert.equal(lockHolder(copy)?.pid, a.pid, 'the note names a live Tabs server')
    const port = await freePort()
    const b = boot(copy, port)
    await waitUntil(() => answers(port), 30_000, 'the server on the copy')
    assert.doesNotMatch(b.out(), waited)
    assert.equal(lockHolder(copy)?.pid, b.child.pid)
    b.child.kill('SIGTERM')
    assert.equal(await b.exit, 0)
    assert.equal(lockHolder(copy), undefined, 'a clean stop takes the note away')
  } finally { await a.cleanup() }
})
