import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { FOLDER_FILE, type FolderChoice } from '@tabs/protocol/dataroot'
import type { WebProfiles } from '../shared/webProfiles'

// Browser profiles (main/webProfiles.ts) and page zoom (main/webZoom.ts) when the data folder changes: their lists are in the data folder, the sessions are in the app's own folder, which all data shares.
const home = mkdtempSync(join(tmpdir(), 'desk-profiles-')), user = join(home, 'user'), parts = join(user, 'Partitions')
const own = join(home, '.boathouse'), backup = join(home, 'Restored')
Object.assign(process.env, { HOME: home, PORT: '9' }) // nothing answers there: the owner's own server is not asked
for (const k of ['TABS_DATA_ROOT', 'BOATHOUSE_DATA_ROOT', 'GROKBOT_DATA_ROOT']) delete process.env[k]
const told: WebProfiles[] = [], cleared: string[] = []
const electron = {
  app: { isPackaged: false, getAppPath: () => home, getPath: () => user, on() {} },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (_ch: string, s: WebProfiles) => told.push(s) } }] },
  session: { fromPartition: (p: string) => ({ clearStorageData: async () => { cleared.push(p) }, clearCache: async () => {} }) },
  webContents: { fromId: () => page },
}
mock.module('electron', { defaultExport: electron, namedExports: electron })
after(() => rmSync(home, { recursive: true, force: true }))

const choose = (c: FolderChoice) => writeFileSync(join(home, FOLDER_FILE), JSON.stringify(c))
const listed = (root: string): string[] => (JSON.parse(readFileSync(join(root, 'browser-profiles.json'), 'utf8')) as WebProfiles).list.map((p) => p.name)
const folder = (id: string) => join(parts, `boathouse-web-p-${id}`)
/** A page signed in to in that profile. */
const signIn = (id: string) => { mkdirSync(folder(id), { recursive: true }); writeFileSync(join(folder(id), 'Cookies'), 'signed in') }

let runs = 0
/** A start of the app, up to the moment its windows can ask. */
async function start() {
  const calls = new Map<string, (...a: unknown[]) => unknown>()
  let up!: () => void
  const m = (await import(`../main/webProfiles?run=${++runs}`)) as typeof import('../main/webProfiles')
  m.registerWebProfiles((ch, fn) => { calls.set(ch, fn as (...a: unknown[]) => unknown) }, new Promise<void>((r) => { up = r }))
  const call = async <T>(ch: string, ...a: unknown[]) => (await calls.get(`webProfiles:${ch}`)!(...a)) as T
  return { names: async () => (await call<WebProfiles>('list')).list.map((p) => p.name), add: async (n: string) => (await call<{ id: string }>('add', n)).id, remove: (id: string) => call<{ ok: boolean }>('remove', id), up: async () => { up(); await new Promise((r) => setImmediate(r)) } }
}

beforeEach(() => {
  for (const d of [own, backup, user, join(home, FOLDER_FILE)]) rmSync(d, { recursive: true, force: true })
  for (const d of [own, backup]) { mkdirSync(d); writeFileSync(join(d, 'server.db'), '') }
  told.length = cleared.length = 0
})

test('a profile made after the backup keeps its sign-ins while the backup is used and after going back', async () => {
  const a = await start(), id = await a.add('Work')
  signIn(id)
  choose({ next: { root: backup, seq: 0 } })
  await start() // the start that opens the backup
  choose({ root: backup, before: [own] })
  const b = await start() // and a later one on it
  assert.deepEqual(await b.names(), [])
  assert.ok(existsSync(join(folder(id), 'Cookies')), 'the backup does not list it, but it is not removed')
  const other = await b.add('Trip')
  signIn(other)
  choose({ before: [backup] })
  const c = await start()
  assert.deepEqual(await c.names(), ['Work'])
  for (const x of [id, other]) assert.ok(existsSync(join(folder(x), 'Cookies')))
})

test('a profile the owner removed is cleared at once, and its folder is gone after the next start; nothing else is', async () => {
  const a = await start(), [work, trip] = [await a.add('Work'), await a.add('Trip')]
  signIn(work); signIn(trip)
  assert.equal((await a.remove(work)).ok, true)
  assert.deepEqual(cleared, [`persist:boathouse-web-p-${work}`])
  assert.equal((await a.remove(work)).ok, false, 'it is gone from the list')
  assert.deepEqual(listed(own), ['Trip'])
  assert.ok(existsSync(folder(work)), 'the app that runs still holds it')
  await start()
  assert.deepEqual(readdirSync(parts), [`boathouse-web-p-${trip}`])
})

test('the start that goes back: a list read before the folder is settled is not kept, shown or written into the other data', async () => {
  await (await start()).add('Work')
  choose({ root: backup, before: [own], next: { root: own, seq: 0 } })
  const c = await start()
  assert.deepEqual(await c.names(), [], 'the server has not switched yet')
  told.length = 0
  choose({ before: [backup] })
  await c.up()
  assert.deepEqual(told.map((s) => s.list.map((p) => p.name)), [['Work']], 'the windows get the list of the data that is open')
  await c.add('Trip')
  assert.deepEqual(listed(own), ['Work', 'Trip'])
  assert.equal(existsSync(join(backup, 'browser-profiles.json')), false)
  told.length = 0
  await (await start()).up()
  assert.deepEqual(told, [], 'an ordinary start tells nothing')
})

let level = 0
/** An owner's tab, as far as the zoom asks about it. */
const page = Object.assign(new EventEmitter(), {
  id: 1, hostWebContents: null, isDestroyed: () => false, getType: () => 'webview', getURL: () => 'https://example.com/', setVisualZoomLevelLimits: async () => {},
  getZoomLevel: () => level, setZoomLevel: (l: number) => { level = l },
})

test('page zoom: the levels saved in the data that is open are kept when the other data was read first', async () => {
  const file = join(own, 'web-zoom.json')
  writeFileSync(file, JSON.stringify({ 'kept.example': 2 }))
  const { installWebZoom, webZoom } = await import('../main/webZoom')
  choose({ root: backup, before: [own], next: { root: own, seq: 0 } })
  installWebZoom(page as never, false)
  page.emit('did-navigate')
  await new Promise((r) => setTimeout(r, 50))
  choose({ before: [backup] })
  await webZoom(1, 'in')
  await new Promise((r) => setTimeout(r, 700)) // written 0.4 s after the change
  const now = JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>
  assert.deepEqual(Object.keys(now).sort(), ['example.com', 'kept.example'])
  assert.equal(now['kept.example'], 2)
})
