import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, type Event, type WebContents } from 'electron'
import { meetingsDesktop } from '../renderer/src/plugins/meetings'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { getOverlay, setOverlay } from './local-settings'
import type { IpcHandle } from './ipc'
import { createOverlay, type Overlay } from './overlay'
import { createBinaryResolver, createRecordingGuard, createSck } from './sck'
import { lifecycle } from './state'
import { hideWindow } from './windowLifecycleLogic'
import { t } from '../shared/i18n'

const MEETING_CHANNELS = ['meetings:sck:available', 'meetings:sck:start', 'meetings:sck:stop', 'meetings:setRecording']
const OVERLAY_CHANNELS = ['overlay:hide', 'overlay:setCompact', 'overlay:captureScreen', 'overlay:openScreenSettings', 'overlay:openMain', 'overlay:toggle', 'overlay:show', 'overlay:isVisible', 'overlay:getSettings', 'overlay:setSettings']

const run = promisify(execFile)
const BIN = 'boathouse-sck'
const SRC = join(__dirname, '../../native/sck/main.swift')
/** How long the recorder may take after its microphone is off: 15 s for the last audio (recorder.ts), then the notes and the end of the meeting. */
const FLUSH_MS = 20_000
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
export function registerMeetings(handle: IpcHandle, getWindow: () => BrowserWindow | null): { onClose: () => Promise<boolean>; stop: () => void } {
  const bins = makeBins() // lazily: userData is final by now
  // A chat in its own window can record too, so what belongs to a recording goes to the window that asked for it, not to the main one.
  let listener: WebContents | null = null // gets the helper's audio
  const send = (to: WebContents | null, ch: string, payload?: unknown) => { if (to && !to.isDestroyed()) to.send(ch, payload) }
  const sck = createSck({
    spawn: (bin) => spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }),
    binary: bins.resolve,
    // Copy into a fresh ArrayBuffer so structured clone does not hand the renderer a view over a pooled Buffer.
    onFrame: (f) => send(listener, 'meetings:sck:frame', { sampleRate: f.sampleRate, pcm: new Uint8Array(f.pcm).buffer }),
    onError: (m) => send(listener, 'meetings:sck:error', m),
  })
  const guard = createRecordingGuard<BrowserWindow, WebContents>({
    block: () => powerSaveBlocker.start('prevent-app-suspension'),
    unblock: (id) => powerSaveBlocker.stop(id),
    ask: async (win, paused) => (await dialog.showMessageBox(win, {
      type: 'question', defaultId: 0, cancelId: 0,
      ...(paused
        ? { message: t('Keep the meeting open?'), detail: t('It is paused, but its microphone is still on.'), buttons: [t('Keep meeting'), t('Stop and close')] }
        : { message: t('Keep recording?'), detail: t('A meeting is being recorded.'), buttons: [t('Keep recording'), t('Stop and close')] }),
    })).response === 0,
    stopCapture: async (who, only) => {
      for (const wc of who) send(wc, 'meetings:stop')
      if (!only || only === listener) await sck.stop() // the helper may belong to a meeting that goes on in another window
    },
    failed: async (win) => { if (!win.isDestroyed()) await dialog.showMessageBox(win, { type: 'warning', message: t('The recording could not be stopped'), detail: t('The window is still open because the microphone may still be on. Quit Tabs to turn it off.'), buttons: [t('OK')] }) },
  })
  // Quitting must stop the helper or the macOS capture indicator stays on. The microphone goes with its window. A quit that was held back (a running Bot, a download) may still be cancelled, so the meeting keeps its sound.
  const quit = (e: Event) => { if (!e.defaultPrevented) void sck.stop() }
  app.on('before-quit', quit)
  app.on('will-quit', quit)
  handle('meetings:sck:available', async () => process.platform === 'darwin' && bins.available())
  // A reload, crash or close of the renderer ends its tracks and its banner; the helper and sleep blocker must not outlive them.
  const watched = new WeakSet<WebContents>()
  const watch = (wc: WebContents) => {
    if (watched.has(wc)) return
    watched.add(wc)
    const off = () => { if (listener === wc) void sck.stop(); guard.set(wc, false) }
    wc.on('render-process-gone', off)
    wc.on('destroyed', off)
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) off() })
    const win = BrowserWindow.fromWebContents(wc)
    if (!win || win === getWindow()) return // index.ts asks for the main window
    win.on('close', (e) => {
      if (lifecycle.isQuitting || !guard.holds(wc)) return
      e.preventDefault()
      void guard.onClose(win, wc).then((keep) => {
        if (keep || win.isDestroyed()) return
        // Closing this window ends its page, so it goes out of sight first and closes once the last audio is sent. Opened again meanwhile, it stays.
        hideWindow(win)
        // Unsaved edits make the page refuse to close, then or at a Quit: out of sight it would hold both back and nobody would know why. No focus: by then the owner is typing elsewhere.
        wc.once('will-prevent-unload', () => win.showInactive())
        const last = setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.close() }, FLUSH_MS).unref()
        win.once('show', () => clearTimeout(last)) // for good: macOS calls a minimized or hidden window not visible, and it may be that again by then
      })
    })
  }
  handle('meetings:sck:start', async function () {
    watch(this.sender)
    if (!sck.running()) listener = this.sender // running: another window's meeting is using it, and start() refuses
    await sck.start()
  })
  handle('meetings:sck:stop', () => sck.stop())
  handle('meetings:setRecording', function (state) {
    const on = state === true || state === 'paused'
    if (on) watch(this.sender)
    guard.set(this.sender, on && state)
  })
  return {
    onClose: async () => { const w = getWindow(); return w ? guard.onClose(w) : false },
    stop() {
      app.removeListener('before-quit', quit)
      app.removeListener('will-quit', quit)
      void sck.stop()
      guard.clear()
      for (const c of MEETING_CHANNELS) ipcMain.removeHandler(c)
    },
  }
}

/** Meetings main-process hooks. Enable registers them; disable runs each returned unregister. */
export function meetingsMainPlugin(d: {
  handle: IpcHandle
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
