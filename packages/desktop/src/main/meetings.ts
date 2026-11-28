import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, dialog, ipcMain, powerSaveBlocker, type BrowserWindow } from 'electron'
import { meetingsDesktop } from '../renderer/src/plugins/meetings'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { getOverlay, setOverlay } from './local-settings'
import { createOverlay, type Overlay } from './overlay'
import { notchWindowIds } from './notchProc'
import { createBinaryResolver, createRecordingGuard, createSck } from './sck'

const MEETING_CHANNELS = ['meetings:sck:available', 'meetings:sck:start', 'meetings:sck:stop', 'meetings:setRecording']
const OVERLAY_CHANNELS = ['overlay:hide', 'overlay:setCompact', 'overlay:captureScreen', 'overlay:openScreenSettings', 'overlay:openMain', 'overlay:toggle', 'overlay:show', 'overlay:isVisible', 'overlay:getSettings', 'overlay:setSettings']

const run = promisify(execFile)
const BIN = 'boathouse-sck'
const SRC = join(__dirname, '../../native/sck/main.swift')
const SWIFTC = '/usr/bin/swiftc' // fixed path: a PATH entry must not decide what compiles our helper

const makeBins = () => createBinaryResolver({
  shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', BIN)] : [join(__dirname, '../../resources/native', BIN)]).find(existsSync),
  out: join(app.getPath('userData'), 'bin', BIN),
  src: SRC,
  exists: existsSync,
  hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
  compile: async (src, dest) => { await run(SWIFTC, ['-O', '-swift-version', '5', src, '-o', dest], { timeout: 120_000 }) },
  rename: renameSync,
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
})
/** Registers the meetings IPC; `handle` is ipc.ts's sender-validating wrapper. `stop` removes it. */
export function registerMeetings(handle: (channel: string, fn: (...a: any[]) => unknown) => void, getWindow: () => BrowserWindow | null): { onClose: () => Promise<boolean>; stop: () => void } {
  const bins = makeBins() // lazily: userData is final by now
  const send = (ch: string, payload: unknown) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  const sck = createSck({
    spawn: (bin, exclude) => spawn(bin, exclude.map(String), { stdio: ['pipe', 'pipe', 'pipe'] }),
    exclude: notchWindowIds,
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
  const quit = () => void sck.stop()
  app.on('before-quit', quit)
  app.on('will-quit', quit)
  handle('meetings:sck:available', async () => process.platform === 'darwin' && bins.available())
  // A reload, crash or close of the renderer ends its tracks and its banner; the helper and sleep blocker must not outlive them.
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
  return {
    onClose: () => guard.onClose(),
    stop() {
      app.removeListener('before-quit', quit)
      app.removeListener('will-quit', quit)
      void sck.stop()
      guard.set(false)
      for (const c of MEETING_CHANNELS) ipcMain.removeHandler(c)
    },
  }
}

/** Meetings main-process hooks. Enable registers them; disable runs each returned unregister. */
export function meetingsMainPlugin(d: {
  handle: (channel: string, fn: (...a: any[]) => unknown) => void
  getWindow: () => BrowserWindow | null
  showMain: () => void
  slot: { overlay: Overlay | null; onClose: () => Promise<boolean> }
}): DesktopPlugin {
  return {
    ...meetingsDesktop,
    windows: () => {
      const o = createOverlay({ getMain: d.getWindow, showMain: d.showMain })
      d.slot.overlay = o
      return () => {
        o.release()
        const w = o.window()
        if (w && !w.isDestroyed()) w.destroy()
        if (d.slot.overlay === o) d.slot.overlay = null
      }
    },
    shortcuts: () => {
      const o = d.slot.overlay
      if (!o) return
      const r = o.start()
      if (!r.ok) console.error('[desktop] overlay shortcuts:', r.errors.join('; '))
      return () => o.release()
    },
    ipc: () => {
      const ov = () => d.slot.overlay
      const h = d.handle
      h('overlay:hide', () => ov()?.hide())
      h('overlay:setCompact', (on) => {
        if (typeof on !== 'boolean') throw new Error('Invalid value')
        ov()?.setCompact(on)
      })
      h('overlay:captureScreen', () => ov()?.captureScreen())
      h('overlay:openScreenSettings', () => ov()?.openScreenSettings())
      h('overlay:openMain', () => ov()?.openMain())
      h('overlay:toggle', () => ov()?.toggle())
      h('overlay:show', () => ov()?.show())
      h('overlay:isVisible', () => ov()?.isVisible() ?? false)
      h('overlay:getSettings', () => getOverlay())
      h('overlay:setSettings', (patch) => {
        const cur = getOverlay()
        const o = ov()
        if (!o) return { ok: false, error: 'Meetings is off', settings: cur }
        const r = setOverlay(patch, (k, accel) => o.setShortcut(k, accel))
        if (r.ok) o.applySettings(r.settings)
        return r.ok ? { ok: true, settings: r.settings } : { ok: false, error: r.error, settings: cur }
      })
      const guard = registerMeetings(h, d.getWindow)
      d.slot.onClose = () => guard.onClose()
      return () => {
        guard.stop()
        d.slot.onClose = async () => false
        for (const c of OVERLAY_CHANNELS) ipcMain.removeHandler(c)
      }
    },
  }
}
