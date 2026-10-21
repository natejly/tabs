import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, dialog, powerSaveBlocker, type BrowserWindow } from 'electron'
import { createBinaryResolver, createRecordingGuard, createSck } from './sck'

const run = promisify(execFile)
const BIN = 'boathouse-sck'
const SRC = join(__dirname, '../../native/sck/main.swift')
const SWIFTC = '/usr/bin/swiftc' // fixed path: a PATH entry must not decide what compiles our helper

const makeBins = () => createBinaryResolver({
  shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'native', BIN)] : [join(__dirname, '../../resources/native', BIN)]).find(existsSync),
  out: join(app.getPath('userData'), 'bin', BIN),
  src: SRC,
  exists: existsSync,
  hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
  compile: async (src, dest) => { await run(SWIFTC, ['-O', '-swift-version', '5', src, '-o', dest], { timeout: 120_000 }) },
  rename: renameSync,
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
})
/** Registers the meetings IPC; `handle` is ipc.ts's sender-validating wrapper. */
export function registerMeetings(handle: (channel: string, fn: (...a: any[]) => unknown) => void, getWindow: () => BrowserWindow | null): { onClose: () => Promise<boolean> } {
  const bins = makeBins() // lazily: userData is final by now
  const send = (ch: string, payload: unknown) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  const sck = createSck({
    spawn: (bin) => spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }),
    binary: bins.resolve,
    // Copy into a fresh ArrayBuffer so structured clone does not hand the renderer a view over a pooled Buffer.
    onFrame: (f) => send('meetings:sck:frame', { sampleRate: f.sampleRate, pcm: new Uint8Array(f.pcm).buffer }),
    onError: (m) => send('meetings:sck:error', m),
  })
  const guard = createRecordingGuard({
    block: () => powerSaveBlocker.start('prevent-app-suspension'),
    unblock: (id) => powerSaveBlocker.stop(id),
    ask: async () => (await dialog.showMessageBox(getWindow()!, { type: 'question', message: 'Keep recording?', detail: 'A meeting is being recorded.', buttons: ['Keep recording', 'Stop and close'], defaultId: 0, cancelId: 0 })).response === 0,
    stopCapture: () => void sck.stop(),
  })
  // Quitting must stop the helper or the macOS capture indicator stays on.
  app.on('before-quit', () => void sck.stop())
  app.on('will-quit', () => void sck.stop())
  handle('meetings:sck:available', async () => process.platform === 'darwin' && bins.available())
  // A reload, crash or close of the renderer ends its tracks and its pill; the helper and sleep blocker must not outlive them.
  const watched = new WeakSet<object>()
  const watch = () => {
    const wc = getWindow()?.webContents
    if (!wc || watched.has(wc)) return
    watched.add(wc)
    const off = () => { void sck.stop(); guard.set(false) }
    wc.on('render-process-gone', off)
    wc.on('destroyed', off)
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) off() })
  }
  handle('meetings:sck:start', () => { watch(); return sck.start() })
  handle('meetings:sck:stop', () => sck.stop())
  handle('meetings:setRecording', (on) => { if (on === true) watch(); guard.set(on === true) })
  return { onClose: () => guard.onClose() }
}
