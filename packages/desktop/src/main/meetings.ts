import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { app, dialog, powerSaveBlocker, type BrowserWindow } from 'electron'
import { createRecordingGuard, createSck } from './sck'

const run = promisify(execFile)
const BIN = 'boathouse-sck'
const SRC = join(__dirname, '../../native/sck/main.swift')

async function hasSwiftc(): Promise<boolean> {
  try { await run('swiftc', ['--version']); return true } catch { return false }
}

async function binaryPath(): Promise<string> {
  const shipped = [join(process.resourcesPath ?? '', 'native', BIN), join(__dirname, '../../resources/native', BIN)]
  const found = (app.isPackaged ? shipped.slice(0, 1) : shipped.slice(1)).find(existsSync)
  if (found) return found
  const out = join(app.getPath('userData'), 'bin', BIN)
  if (existsSync(out)) return out
  if (!existsSync(SRC) || !(await hasSwiftc())) throw new Error('System audio capture is not available: the helper is not built and swiftc was not found.')
  mkdirSync(dirname(out), { recursive: true })
  try { await run('swiftc', ['-O', '-swift-version', '5', SRC, '-o', out], { timeout: 120_000 }) } catch { throw new Error('Could not build the system audio helper.') }
  return out
}

export const sckAvailable = async () => process.platform === 'darwin' && (existsSync(await binaryPath().catch(() => '')) || (await hasSwiftc()))

/** Registers the meetings IPC; `handle` is ipc.ts's sender-validating wrapper. */
export function registerMeetings(handle: (channel: string, fn: (...a: any[]) => unknown) => void, getWindow: () => BrowserWindow | null): { onClose: () => Promise<boolean> } {
  const send = (ch: string, payload: unknown) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  const sck = createSck({
    spawn: (bin) => spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }),
    binary: binaryPath,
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
  handle('meetings:sck:available', () => sckAvailable())
  handle('meetings:sck:start', () => sck.start())
  handle('meetings:sck:stop', () => sck.stop())
  handle('meetings:setRecording', (on) => guard.set(on === true))
  return { onClose: () => guard.onClose() }
}
