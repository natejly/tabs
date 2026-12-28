import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@tabs/protocol'
import { dataRootId, FOLDER_FILE, readFolderChoice } from '@tabs/protocol/dataroot'
import { ChaosServer, freePort, waitUntil } from './chaos/harness.js'
import { answers, boot, folder, serverDir } from './datalock.helper.js'
import type { FolderView } from './plugins/backup/folder.js'

// Real servers on a throwaway home folder: back up, restore, "Use this backup", and back. macOS keeps the backup's key in the login keychain, which a test must not touch.
const skip = process.platform === 'darwin' && 'the backup key would go to the login keychain'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

class Server extends ChaosServer {
  constructor(readonly home: string) {
    super({ env: { HOME: home, TABS_DATA_ROOT: path.join(home, '.boathouse') } }) // the home folder's name, as the app and the background service pass it on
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
  /** Pairs a device; its token. */
  async pair(label: string): Promise<string> {
    const { code } = (await this.api('POST', '/api/devices/pair/start', { url: 'http://100.64.0.1:4000', grant: 'owner' })).body
    return (await (await fetch(`${this.url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label, platform: 'linux', machineId: `m-${label}` }) })).json() as { deviceToken: string }).deviceToken
  }
  gets = async (token: string) => (await fetch(`${this.url}/api/agents`, { headers: { authorization: `Bearer ${token}` } })).status
  unpair = async (label: string) => assert.equal((await this.api('DELETE', `/api/devices/m-${label}`)).status, 200)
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

test('a device that was removed stays removed on the other data, whichever of the two it was removed on and whenever', { skip, timeout: 240_000 }, async () => {
  const s = new Server(fs.realpathSync(folder()))
  try {
    await s.start()
    const kept = await s.pair('kept'), lost = await s.pair('lost'), late = await s.pair('late'), sold = await s.pair('sold')
    await s.kill('SIGTERM')
    const { dest } = await s.story() // the backup knows all four
    assert.deepEqual(await Promise.all([kept, lost, late, sold].map(s.gets)), [200, 200, 200, 200])
    await s.unpair('lost')
    await s.use(dest)
    await s.unpair('late') // asked for already, and still counts
    await s.restart('SIGTERM')
    assert.equal(await s.used(), dataRootId(dest))
    assert.deepEqual(await Promise.all([kept, lost, late, sold].map(s.gets)), [200, 401, 401, 200])
    assert.deepEqual((await s.api<{ label: string }[]>('GET', '/api/devices')).body.map((d) => d.label).sort(), ['kept', 'sold'])

    const again = await s.pair('lost') // the owner lets it in again, here
    await s.unpair('sold')
    await s.use(s.own)
    await s.restart('SIGTERM')
    assert.equal(await s.used(), dataRootId(s.own))
    assert.deepEqual(await Promise.all([kept, lost, late, sold, again].map(s.gets)), [200, 401, 401, 401, 401])
  } finally { await s.cleanup() }
})

test('a phone that was removed stays removed on a second backup, also when the first one is from before it was paired', { skip, timeout: 240_000 }, async () => {
  const s = new Server(fs.realpathSync(folder()))
  try {
    const { dest: monday } = await s.story(), wednesday = path.join(s.home, 'Wednesday')
    const phone = await s.pair('phone')
    assert.equal((await s.api('POST', '/api/apps/backup/run', {})).body.lastRuns.local.status, 'ok')
    await s.unpair('phone')
    await s.use(monday)
    await s.restart('SIGTERM')
    assert.deepEqual([await s.used(), await s.gets(phone)], [dataRootId(monday), 401])

    const snaps = (await s.api<{ id: string; repo: string; at: number }[]>('GET', '/api/apps/backup/snapshots?target=local')).body.sort((a, b) => b.at - a.at)
    const r = await s.api('POST', '/api/apps/backup/restore', { target: 'local', snapshot: snaps[0]!.id, repo: snaps[0]!.repo, dest: wednesday, passphrase: 'a long passphrase' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    await s.use(wednesday)
    await s.restart('SIGTERM')
    assert.deepEqual([await s.used(), await s.gets(phone)], [dataRootId(wednesday), 401])
    assert.ok((await s.api<{ kind: string }[]>('GET', '/api/devices')).body.every((d) => !JSON.stringify(d).includes('m-phone')), 'it was known there, and is not any more')
  } finally { await s.cleanup() }
})

test('a data folder set in a .env file is used as it is, whatever folder was chosen in the app', { timeout: 120_000 }, async () => {
  const home = fs.realpathSync(folder()), dev = path.join(home, 'dev'), other = path.join(home, 'Restored'), cwd = path.join(home, 'checkout'), own = path.join(home, '.boathouse')
  for (const d of [own, other, cwd]) fs.mkdirSync(d)
  const first = await freePort(), a = boot(other, first, undefined, { HOME: home }) // makes a database there
  await waitUntil(() => answers(first), 30_000, 'the first server')
  a.child.kill('SIGTERM')
  await a.exit
  const choice = JSON.stringify({ root: other, before: [own] })
  fs.writeFileSync(path.join(home, FOLDER_FILE), choice)
  const port = await freePort()
  fs.writeFileSync(path.join(cwd, '.env'), `TABS_DATA_ROOT=${dev}\nPORT=${port}\n`)
  const { TABS_DATA_ROOT: _, GROKBOT_DATA_ROOT: __, PORT: ___, ...env } = process.env
  const c = spawn('node', ['--import', import.meta.resolve('tsx'), path.join(serverDir, 'src/main.ts')], { cwd, stdio: 'ignore', env: { ...env, HOME: home, TABS_FAKE_PROVIDER: '1', TABS_NO_DAEMON: '1' } })
  const exit = new Promise((r) => c.once('exit', r))
  try {
    await waitUntil(() => answers(port), 30_000, 'the server on the port in the .env file')
    assert.equal(((await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as { dataRootId: string }).dataRootId, dataRootId(dev))
    assert.equal(fs.readFileSync(path.join(home, FOLDER_FILE), 'utf8'), choice)
  } finally { c.kill('SIGTERM'); await exit }
})

test('a server that is on hold (TABS_HOLD_FILE) after it opened another folder answers, and settles on that folder only once the hold is over', { timeout: 120_000 }, async () => {
  const home = fs.realpathSync(folder()), other = path.join(home, 'Restored'), own = path.join(home, '.boathouse'), hold = path.join(home, 'hold')
  for (const d of [own, other]) fs.mkdirSync(d)
  const first = await freePort(), a = boot(other, first, undefined, { HOME: home }) // makes a database there
  await waitUntil(() => answers(first), 30_000, 'the first server')
  a.child.kill('SIGTERM')
  await a.exit
  fs.writeFileSync(path.join(home, FOLDER_FILE), JSON.stringify({ next: { root: other, seq: 0 } }))
  fs.writeFileSync(hold, '')
  const port = await freePort(), b = boot(own, port, undefined, { HOME: home, TABS_HOLD_FILE: hold }), at = `http://127.0.0.1:${port}`
  try {
    await waitUntil(async () => (await answers(port)) && ((await (await fetch(`${at}/ready`)).json()) as { state: string }).state === 'hold', 30_000, 'the hold')
    const c = readFolderChoice(home)
    assert.deepEqual([c.root, c.next?.root, c.trying], [undefined, other, true], 'it can still fail, and then the next start opens the earlier folder')
    fs.rmSync(hold)
    await waitUntil(() => readFolderChoice(home).root === other, 30_000, 'the switch to be settled')
    assert.equal(readFolderChoice(home).next, undefined)
    assert.equal(((await (await fetch(`${at}/health`)).json()) as { dataRootId: string }).dataRootId, dataRootId(other))
  } finally { b.child.kill('SIGTERM'); await b.exit }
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

    // Nothing else is ever changed by an owner's own TABS_DATA_ROOT.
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
