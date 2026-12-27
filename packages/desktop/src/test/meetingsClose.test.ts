import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'

// "Stop and close" in the main process: who is told to stop, and what a quit does. Needs --experimental-test-module-mocks (see package.json test).
const app = Object.assign(new EventEmitter(), { isPackaged: false, getPath: () => '/nowhere' })
const wins: Win[] = []
const asked: { win: unknown; message: string; detail: string }[] = []
let answer = 1 // 0 Keep recording, 1 Stop and close
class Win extends EventEmitter {
  sent: string[] = []
  visible = true
  dead = false
  unsaved = false // the page's beforeunload handler refuses to go
  webContents = Object.assign(new EventEmitter(), { isDestroyed: () => this.dead, send: (ch: string) => { this.sent.push(ch) } })
  constructor() { super(); wins.push(this) }
  isDestroyed() { return this.dead }
  isVisible() { return this.visible }
  isFullScreen() { return false }
  setFullScreen() {}
  hide() { this.visible = false }
  showInactive() { this.visible = true; this.emit('show') }
  close() {
    const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
    this.emit('close', e)
    if (e.defaultPrevented) return
    if (this.unsaved) this.webContents.emit('will-prevent-unload', e)
    else this.destroy()
  }
  destroy() { this.dead = true; this.webContents.emit('destroyed') }
}
const blocked = new Set<number>()
let ids = 0
const electron = {
  app,
  BrowserWindow: { fromWebContents: (wc: unknown) => wins.find((w) => w.webContents === wc) ?? null },
  dialog: { showMessageBox: async (win: unknown, o: { message: string; detail: string }) => { asked.push({ win, message: o.message, detail: o.detail }); return { response: answer } } },
  ipcMain: { removeHandler() {} },
  powerSaveBlocker: { start: () => { blocked.add(++ids); return ids }, stop: (id: number) => blocked.delete(id) },
}
mock.module('electron', { namedExports: electron })
const here = (p: string) => new URL(p, import.meta.url).href
mock.module(here('../main/overlay.ts'), { namedExports: { createOverlay: () => ({}) } })
mock.module(here('../main/local-settings.ts'), { namedExports: { getOverlay: () => ({}), setOverlay: () => ({}) } })
let helperStops = 0
const real = await import('../main/sck')
type SckDeps = Parameters<typeof real.createSck>[0]
let helper: Partial<SckDeps> | null = null // set: the real createSck with these in place of the real helper
mock.module(here('../main/sck.ts'), { namedExports: { ...real, createSck: (d: SckDeps) => (helper ? real.createSck({ ...d, ...helper }) : { start: async () => {}, stop: async () => { helperStops++ }, running: () => false }) } })
Object.assign(globalThis, { __dirname: import.meta.dirname }) // the main bundle is CommonJS
const { registerMeetings } = await import('../main/meetings')
const { lifecycle } = await import('../main/state')

async function setup(keep = false) {
  asked.length = 0; helperStops = 0; answer = keep ? 0 : 1; lifecycle.isQuitting = false; blocked.clear()
  const main = new Win(), chat = new Win()
  const fns = new Map<string, (this: unknown, ...a: unknown[]) => unknown>()
  const m = registerMeetings((ch, fn) => { fns.set(ch, fn as never) }, () => main as never)
  /** The call a window's page makes. */
  const call = (from: Win, ch: string, ...a: unknown[]) => fns.get(ch)!.call({ sender: from.webContents }, ...a)
  return { main, chat, m, call }
}
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)) }

test('Stop and close: the main window is told to stop, and the close waits for its answer', async () => {
  const { main, m, call } = await setup()
  await call(main, 'meetings:setRecording', true)
  let keep: boolean | undefined
  void m.onClose().then((k) => { keep = k })
  await settle()
  assert.deepEqual(asked.map((a) => a.message), ['Keep recording?'])
  assert.deepEqual(main.sent, ['meetings:stop'])
  assert.equal(helperStops, 1)
  assert.equal(keep, undefined, 'the window must not hide while the microphone is open')
  await call(main, 'meetings:setRecording', false)
  await settle()
  assert.equal(keep, false)
  assert.equal(await m.onClose(), false)
  assert.equal(asked.length, 1, 'a second close asks nothing')
  m.stop()
})

test('Keep recording: nothing is stopped', async () => {
  const { main, m, call } = await setup(true)
  await call(main, 'meetings:setRecording', true)
  assert.equal(await m.onClose(), true)
  assert.deepEqual(main.sent, [])
  assert.equal(helperStops, 0)
  assert.equal(blocked.size, 1)
  m.stop()
})

test('a meeting recorded in a chat window: closing the main window stops that one', async () => {
  const { main, chat, m, call } = await setup()
  await call(chat, 'meetings:setRecording', true)
  await call(main, 'meetings:setRecording', false) // another window's word does not count
  const closing = m.onClose()
  await settle()
  assert.deepEqual([main.sent, chat.sent], [[], ['meetings:stop']])
  assert.equal(asked[0]!.win, main)
  await call(chat, 'meetings:setRecording', false)
  assert.equal(await closing, false)
  m.stop()
})

test('closing the chat window that records asks too, hides once the microphone is off, and closes after the last audio is sent', async (t) => {
  const { chat, m, call } = await setup()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  await settle()
  assert.equal(asked[0]!.win, chat)
  assert.deepEqual(chat.sent, ['meetings:stop'])
  assert.deepEqual([chat.dead, chat.visible], [false, true], 'still open while the microphone is')
  await call(chat, 'meetings:setRecording', false)
  await settle()
  assert.deepEqual([chat.dead, chat.visible], [false, false])
  t.mock.timers.tick(20_000)
  assert.equal(chat.dead, true)
  assert.equal(asked.length, 1)
  m.stop()
})

test('a chat window opened again while it finishes stays open', async (t) => {
  const { chat, m, call } = await setup()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  await settle()
  await call(chat, 'meetings:setRecording', false)
  await settle()
  chat.showInactive()
  chat.visible = false // minimized, or the app hidden (Command+H): macOS then calls it not visible
  t.mock.timers.tick(20_000)
  assert.equal(chat.dead, false)
  m.stop()
})

test('a chat window with unsaved edits comes back: its page refuses to close, and out of sight nobody would know', async (t) => {
  const { chat, m, call } = await setup()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  chat.unsaved = true
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  await settle()
  await call(chat, 'meetings:setRecording', false)
  await settle()
  assert.equal(chat.visible, false)
  t.mock.timers.tick(20_000)
  assert.deepEqual([chat.dead, chat.visible], [false, true])
  m.stop()
})

test('a quit while that window is out of sight: the edits that hold the quit back are shown', async (t) => {
  const { chat, m, call } = await setup()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  chat.unsaved = true
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  await settle()
  await call(chat, 'meetings:setRecording', false)
  await settle()
  assert.equal(chat.visible, false)
  lifecycle.isQuitting = true
  chat.close() // what app.quit() does
  assert.deepEqual([chat.dead, chat.visible], [false, true])
  lifecycle.isQuitting = false
  m.stop()
})

test('Keep recording keeps the chat window', async () => {
  const { chat, m, call } = await setup(true)
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  await settle()
  assert.deepEqual([chat.dead, chat.visible, chat.sent], [false, true, []])
  m.stop()
})

test('a chat window that goes away while it records leaves nothing for the main window to ask about', async () => {
  const { main, chat, m, call } = await setup()
  await call(chat, 'meetings:setRecording', true)
  main.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }) // the main page reloading is not the recorder
  assert.equal(blocked.size, 1)
  chat.destroy()
  assert.equal(blocked.size, 0)
  assert.equal(await m.onClose(), false)
  assert.equal(asked.length, 0)
  m.stop()
})

test('two windows record: closing the main window stops both, and waits for both', async () => {
  const { main, chat, m, call } = await setup()
  await call(main, 'meetings:setRecording', true)
  await call(chat, 'meetings:setRecording', true)
  let keep: boolean | undefined
  void m.onClose().then((k) => { keep = k })
  await settle()
  assert.deepEqual([main.sent, chat.sent], [['meetings:stop'], ['meetings:stop']])
  await call(chat, 'meetings:setRecording', false)
  await settle()
  assert.equal(keep, undefined, 'the main window still has its own microphone on')
  assert.equal(blocked.size, 1)
  await call(main, 'meetings:setRecording', false)
  await settle()
  assert.equal(keep, false)
  assert.equal(asked.length, 1)
  assert.equal(blocked.size, 0)
  m.stop()
})

test('two windows record and the later meeting ends first: the main window still asks', async () => {
  const { main, chat, m, call } = await setup(true)
  await call(main, 'meetings:setRecording', true)
  await call(chat, 'meetings:setRecording', true)
  await call(chat, 'meetings:setRecording', false)
  assert.equal(blocked.size, 1, 'the main window is still recording')
  assert.equal(await m.onClose(), true)
  assert.equal(asked.length, 1)
  m.stop()
})

test('two windows record: closing the chat window ends only its own meeting', async () => {
  const { main, chat, m, call } = await setup()
  await call(main, 'meetings:sck:start')
  await call(main, 'meetings:setRecording', true)
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  await settle()
  assert.deepEqual([main.sent, chat.sent], [[], ['meetings:stop']])
  assert.equal(helperStops, 0, 'the main window is using the helper')
  assert.equal(chat.visible, true)
  await call(chat, 'meetings:setRecording', false)
  await settle()
  assert.equal(chat.visible, false)
  assert.equal(blocked.size, 1)
  m.stop()
})

test('the main window closes while the chat window asks: it asks for itself and does not take that answer', async () => {
  const { main, chat, m, call } = await setup()
  await call(main, 'meetings:setRecording', true)
  await call(chat, 'meetings:setRecording', true)
  chat.close()
  let keep: boolean | undefined
  void m.onClose().then((k) => { keep = k })
  await settle()
  assert.deepEqual(asked.map((a) => a.win === main ? 'main' : 'chat').sort(), ['chat', 'main'])
  await call(chat, 'meetings:setRecording', false)
  await settle()
  assert.deepEqual([chat.visible, keep], [false, undefined])
  await call(main, 'meetings:setRecording', false)
  await settle()
  assert.equal(keep, false)
  m.stop()
})

test('a paused meeting holds the microphone: closing asks, and stops it; the computer may sleep meanwhile', async () => {
  const { main, m, call } = await setup()
  await call(main, 'meetings:setRecording', true)
  await call(main, 'meetings:setRecording', 'paused')
  assert.equal(blocked.size, 0)
  let keep: boolean | undefined
  void m.onClose().then((k) => { keep = k })
  await settle()
  assert.deepEqual(asked.map((a) => [a.message, a.detail]), [['Keep the meeting open?', 'It is paused, but its microphone is still on.']])
  assert.deepEqual(main.sent, ['meetings:stop'])
  assert.equal(keep, undefined)
  await call(main, 'meetings:setRecording', false)
  await settle()
  assert.equal(keep, false)
  m.stop()
})

test('a paused meeting in a chat window: closing that window asks too', async () => {
  const { chat, m, call } = await setup(true)
  await call(chat, 'meetings:setRecording', true)
  await call(chat, 'meetings:setRecording', 'paused')
  chat.close()
  await settle()
  assert.deepEqual([asked.length, chat.dead, chat.visible], [1, false, true])
  m.stop()
})

test('a quit closes the recording window without a question; a quit that was held back leaves the sound on', async () => {
  const { chat, m, call } = await setup()
  await call(chat, 'meetings:setRecording', true)
  app.emit('before-quit', { defaultPrevented: true })
  assert.equal(helperStops, 0, 'the owner may still cancel')
  app.emit('before-quit', { defaultPrevented: false })
  assert.equal(helperStops, 1)
  lifecycle.isQuitting = true
  chat.close()
  assert.equal(chat.dead, true)
  assert.equal(asked.length, 0)
  lifecycle.isQuitting = false
  m.stop()
})

/** The real helper code around a fake process; `built` ends the compile. */
async function withHelper(run: (x: Awaited<ReturnType<typeof setup>> & { built: () => void; procs: (EventEmitter & { stdout: EventEmitter; stderr: EventEmitter })[] }) => Promise<void>) {
  let built!: () => void
  const compiled = new Promise<string>((r) => { built = () => r('/bin/x') })
  const procs: (EventEmitter & { stdout: EventEmitter; stderr: EventEmitter })[] = []
  helper = {
    binary: () => compiled,
    spawn: () => {
      const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => { setImmediate(() => p.emit('exit', null)); return true } })
      procs.push(p)
      return p as never
    },
  }
  try { await run({ ...(await setup()), built, procs }) } finally { helper = null }
}
const frame = Buffer.from([2, 0, 0, 0, 5, 6])

test('a second window asks for the system audio while the first one still builds the helper: refused, and the sound goes to the first', () => withHelper(async ({ main, chat, m, call, built, procs }) => {
  const first = call(main, 'meetings:sck:start') as Promise<void>
  await assert.rejects(call(chat, 'meetings:sck:start') as Promise<void>, /already running/)
  built()
  await settle()
  procs[0]!.stderr.emit('data', Buffer.from('READY\n'))
  await first
  procs[0]!.stdout.emit('data', frame)
  assert.deepEqual([main.sent, chat.sent], [['meetings:sck:frame'], []])
  m.stop()
}))

test('a window that goes away while the helper is being built: it never starts, and the next window can', () => withHelper(async ({ main, chat, m, call, built, procs }) => {
  const first = call(chat, 'meetings:sck:start') as Promise<void>
  const refused = assert.rejects(first, /stopped/)
  chat.destroy()
  await refused
  const second = call(main, 'meetings:sck:start') as Promise<void>
  built()
  await settle()
  assert.equal(procs.length, 1)
  procs[0]!.stderr.emit('data', Buffer.from('READY\n'))
  await second
  procs[0]!.stdout.emit('data', frame)
  assert.deepEqual([main.sent, chat.sent], [['meetings:sck:frame'], []])
  m.stop()
}))
