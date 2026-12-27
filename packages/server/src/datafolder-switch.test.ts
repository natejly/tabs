import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { dataRootId, FOLDER_FILE, readFolderChoice } from '@boathouse/protocol/dataroot'
import { ChaosServer, freePort, waitUntil } from './chaos/harness.js'
import { answers, boot, folder } from './datalock.helper.js'
import type { FolderView } from './plugins/backup/folder.js'

// Real servers on a throwaway home folder: back up, restore, "Use this backup", and back. macOS keeps the backup's key in the login keychain, which a test must not touch.
const skip = process.platform === 'darwin' && 'the backup key would go to the login keychain'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

class Server extends ChaosServer {
  constructor(readonly home: string) {
    super({ env: { HOME: home, BOATHOUSE_DATA_ROOT: path.join(home, '.boathouse') } }) // the home folder's name, as the app and the background service pass it on
    fs.mkdirSync(path.join(home, '.boathouse'))
    fs.symlinkSync(path.join(home, '.boathouse'), path.join(this.root, 'data')) // where the harness reads the token; a backup has the same one
  }
  get own(): string { return path.join(this.home, '.boathouse') }
  used = async () => ((await (await fetch(`${this.url}/health`)).json()) as { dataRootId: string }).dataRootId
  folder = async () => (await this.api<{ folder: FolderView }>('GET', '/api/apps/backup')).body.folder
  said = async (agentId: string) => (await this.api<{ entries: Entry[] }>('GET', `/api/agents/${agentId}/transcript?limit=500`)).body.entries.flatMap((e) => (e.body.kind === 'user_message' ? [e.body.text] : []))
  routines = async () => (await this.api<{ name: string }[]>('GET', '/api/routines')).body.map((r) => r.name).filter((n) => n.startsWith('Test '))
  async tell(agentId: string, text: string): Promise<void> {
    assert.equal((await this.api('POST', '/api/sendPrompt', { agentId, messageId: text, text })).status, 200)
    await waitUntil(async () => (await this.said(agentId)).includes(text) && (await this.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((a) => a.id === agentId)?.status === 'idle', 20_000, `the turn for "${text}"`)
  }
  async routine(agentId: string, name: string): Promise<void> { assert.equal((await this.api('POST', '/api/routines', { agentId, name, reminder: 'x', trigger: { kind: 'cron', cron: '0 9 * * *' } })).status, 201) }
  /** A Bot with a chat, a file and a routine; a backup of that, restored; then more of each. */
  async story(): Promise<{ bot: string; file: string; dest: string }> {
    await this.start()
    const bot = (await this.api('POST', '/api/agents', { name: 'Keeper' })).body.id as string
    await this.tell(bot, 'before the backup')
    await this.routine(bot, 'Test before')
    const form = new FormData()
    form.set('agentId', bot)
    form.set('file', new Blob([Buffer.from(PNG, 'base64')]), 'photo.png') // kept on disk, not in the database
    const file = ((await (await fetch(`${this.url}/api/files/upload`, { method: 'POST', headers: { authorization: `Bearer ${this.token}` }, body: form })).json()) as { id: string }).id
    assert.ok(file)
    assert.equal((await this.api('PUT', '/api/apps/backup', { enabled: true, mode: 'passphrase', intervalHours: 24, keep: 14, targets: {}, passphrase: 'a long passphrase' })).status, 200)
    assert.equal((await this.api('POST', '/api/apps/backup/run', {})).body.lastRuns.local.status, 'ok')
    const [snap] = (await this.api('GET', '/api/apps/backup/snapshots?target=local')).body
    const r = await this.api('POST', '/api/apps/backup/restore', { target: 'local', snapshot: snap.id, repo: snap.repo })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    await this.tell(bot, 'after the backup')
    await this.routine(bot, 'Test after')
    return { bot, file, dest: r.body.dest as string }
  }
  bytes = async (file: string) => Buffer.from(await (await fetch(`${this.url}/api/files/${file}/blob`, { headers: { authorization: `Bearer ${this.token}` } })).arrayBuffer()).toString('base64')
  use = async (root: string) => { const r = await this.api('POST', '/api/apps/backup/use', { root }); assert.equal(r.status, 200, JSON.stringify(r.body)) }
}
/** What must not change in the folder left behind: all of it but the lock and what a stopping server writes last. */
const contents = (root: string) => Object.fromEntries(fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => !/^(server\.(db-|lock)|logs\/)/.test(f) && fs.statSync(path.join(root, f)).isFile()).sort().map((f) => [f, fs.readFileSync(path.join(root, f), 'base64')]))

test('back up, restore, use it, and go back: chats, a file and a routine each time; a client that saw more is told to load again', { skip, timeout: 240_000 }, async () => {
  const s = new Server(fs.realpathSync(folder()))
  try {
    const { bot, file, dest } = await s.story()
    const seen = Math.max(...(await s.events({ agentId: bot }, (e) => e.event === 'entry' && e.data.body.text === 'after the backup', 3000)).filter((e) => e.event === 'entry').map((e) => e.data.updatedSeq as number))
    await s.use(dest)
    assert.equal(await s.used(), dataRootId(s.own), 'not before a restart')
    await s.kill('SIGTERM')
    const was = contents(s.own)

    await s.start()
    assert.equal(await s.used(), dataRootId(dest))
    assert.deepEqual(await s.said(bot), ['before the backup'])
    assert.deepEqual(await s.routines(), ['Test before'])
    assert.equal(await s.bytes(file), PNG)
    const f = await s.folder()
    assert.deepEqual([f.root, f.next, f.failed, f.others], [dest, undefined, undefined, [{ root: s.own, used: true }]])
    const { label } = (await s.api('GET', '/api/recovery/service')).body
    assert.ok(label.includes(dataRootId(s.own)), `one background service, whichever folder is used: ${label}`)
    assert.ok((await s.events({ agentId: bot, since: seen }, (e) => e.event === 'resync', 3000)).some((e) => e.event === 'resync'))
    await s.tell(bot, 'on the backup')
    await s.restart('SIGTERM')
    assert.deepEqual(await s.said(bot), ['before the backup', 'on the backup'], 'it stays there')
    assert.deepEqual(contents(s.own), was, 'not a byte of the earlier data changed')

    await s.use(s.own)
    await s.restart('SIGTERM')
    assert.equal(await s.used(), dataRootId(s.own))
    assert.deepEqual(await s.said(bot), ['before the backup', 'after the backup'])
    assert.deepEqual((await s.routines()).sort(), ['Test after', 'Test before'])
    assert.equal(await s.bytes(file), PNG)
    const back = await s.folder()
    assert.deepEqual([back.next, back.failed, back.others.map((o) => [o.root, o.used])], [undefined, undefined, [[dest, true]]])
  } finally { await s.cleanup() }
})

test('a switch that fails, or is cut off halfway, ends on the current data and says why', { skip, timeout: 240_000 }, async () => {
  const s = new Server(fs.realpathSync(folder()))
  const all = ['before the backup', 'after the backup']
  try {
    const { bot, dest } = await s.story()
    const card = async () => (await s.api<{ entries: Entry[] }>('GET', `/api/agents/${(await s.api<{ id: string; isMain?: boolean }[]>('GET', '/api/agents')).body.find((a) => a.isMain)!.id}/transcript?limit=500`)).body.entries.map((e) => JSON.stringify(e.body)).filter((b) => b.includes('Tabs opened your earlier data')).length
    await s.use(dest)
    await s.kill('SIGTERM')
    // Killed between "opening it" and "it is up".
    const port = await freePort(), b = boot(s.own, port, undefined, { HOME: s.home })
    await waitUntil(() => readFolderChoice(s.home).trying, 30_000, 'the switch to begin')
    b.child.kill('SIGKILL')
    await b.exit
    assert.equal(await answers(port), false)
    await s.start()
    assert.equal(await s.used(), dataRootId(s.own))
    assert.deepEqual(await s.said(bot), all)
    const f = await s.folder()
    assert.deepEqual([f.root, f.next, f.failed?.root], [s.own, undefined, dest])
    assert.match(f.failed!.why, /stopped before/)
    assert.equal(await card(), 1)

    // Damaged after the check.
    await s.use(dest)
    assert.equal((await s.folder()).failed, undefined)
    await s.kill('SIGTERM')
    const db = path.join(dest, 'server.db')
    fs.writeFileSync(db, Buffer.alloc(fs.statSync(db).size, 0x5a))
    await s.start()
    assert.equal(await s.used(), dataRootId(s.own))
    assert.deepEqual(await s.said(bot), all)
    assert.match((await s.folder()).failed!.why, /its database is damaged/)

    // Nothing else is ever changed by an owner's own BOATHOUSE_DATA_ROOT.
    const set = folder(), p2 = await freePort()
    fs.writeFileSync(path.join(s.home, FOLDER_FILE), JSON.stringify({ next: { root: dest, seq: 0 } }))
    const c = boot(set, p2, undefined, { HOME: s.home })
    await waitUntil(() => answers(p2), 30_000, 'the server on its own folder')
    assert.ok(fs.existsSync(path.join(set, 'server.db')))
    assert.equal(readFolderChoice(s.home).next?.root, dest)
    c.child.kill('SIGTERM')
    await c.exit
  } finally { await s.cleanup() }
})
