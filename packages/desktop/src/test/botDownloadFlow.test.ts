import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'

const root = mkdtempSync(join(tmpdir(), 'botdl-'))
mock.module('electron', { namedExports: { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }, dialog: {} } })
mock.module(new URL('../main/server.ts', import.meta.url).href, { namedExports: { serverUrl: () => 'http://server.invalid', checkedToken: async () => 't' } })
let answer: (allow: boolean) => void = () => {}
mock.method(globalThis, 'fetch', () => new Promise((ok) => { answer = (allow) => ok(new Response(JSON.stringify({ allow }))) }))
after(() => rmSync(root, { recursive: true, force: true }))

/** A download as Electron runs it: pause() does not stop bytes that are already on the way. */
class Item extends EventEmitter {
  path = ''; paused = false; over = false
  constructor(readonly name: string) { super() }
  getURL() { return 'https://files.example/x' }
  getFilename() { return this.name }
  getTotalBytes() { return 4 }
  getReceivedBytes() { return existsSync(this.path) ? 4 : 0 }
  setSavePath(p: string) { this.path = p }
  isPaused() { return this.paused }
  pause() { this.paused = true }
  resume() { this.paused = false }
  cancel() { if (!this.over) { this.over = true; this.emit('done', {}, 'cancelled') } }
  arrive() { writeFileSync(this.path, 'data'); this.over = true; this.emit('done', {}, 'completed') }
}
const settle = () => new Promise((r) => setTimeout(r, 20))
const onDisk = (): string[] => readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)

const load = () => import('../main/botDownloads')
const offer = async (bot: string, name: string) => { const m = await load(), item = new Item(name); m.offerBotDownload(item as never, bot, undefined); return { m, item } }

test('a file that arrives before the owner answers is saved on Allow', async () => {
  const { m, item } = await offer('a', 'early.csv')
  item.arrive()
  await settle()
  assert.deepEqual(m.botDownloadsOf('a'), [], 'not readable before the yes')
  assert.equal(m.botActiveOf('a')[0]!.waiting, true)
  answer(true); await settle()
  assert.deepEqual(m.botActiveOf('a'), [])
  assert.equal(m.botDownloadsOf('a')[0]!.path, join(root, 'bot-downloads', 'a', 'early.csv'))
  assert.ok(existsSync(m.botDownloadsOf('a')[0]!.path))
  rmSync(m.botDownloadsOf('a')[0]!.path)
})

test('a file that arrives after Allow is saved too', async () => {
  const { m, item } = await offer('b', 'late.csv')
  answer(true); await settle()
  assert.equal(m.botActiveOf('b')[0]!.waiting, false)
  item.arrive(); await settle()
  assert.equal(m.botDownloadsOf('b')[0]!.name, 'late.csv')
  rmSync(m.botDownloadsOf('b')[0]!.path)
})

test('No after the file arrived leaves nothing on disk', async () => {
  const { m, item } = await offer('c', 'no.csv')
  item.arrive()
  answer(false); await settle()
  assert.deepEqual([m.botDownloadsOf('c'), m.botActiveOf('c'), onDisk()], [[], [], []])
})

test('a download the Bot cancelled is not saved by a later Allow', async () => {
  const { m, item } = await offer('d', 'gone.csv')
  item.arrive()
  assert.equal(m.cancelBotDownload('d', 'gone.csv'), true)
  assert.deepEqual(m.botActiveOf('d'), [])
  answer(true); await settle()
  assert.deepEqual([m.botDownloadsOf('d'), onDisk()], [[], []])
})
