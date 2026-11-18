// Dictate anywhere, main process only: shortcut -> act capture -> stt mic -> clean -> act paste. No renderer IPC carries text or an insert call.
import { spawn, type ChildProcess } from 'node:child_process'
import { globalShortcut, ipcMain, Notification, powerMonitor, shell } from 'electron'
import { nativeNote } from './notify'
import type { DictationPrefs } from '@boathouse/protocol'
import { dictationDesktop } from '../renderer/src/plugins/dictation'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import type { IpcHandle } from './ipc'
import { bundleBins, sttBins } from './appleStt'
import { sttFrame } from './appleSttWire'
import { createDictationController, parseActLine, parseMicLine, type ActReply } from './dictationLogic'
import { getDictation, getHalted, setDictation } from './local-settings'
import { notchStatus } from './notchPlugin'
import { onStateChange, state } from './state'

const CHANNELS = ['dictation:getSettings', 'dictation:setSettings', 'dictation:openAccessibility']
const ACCESSIBILITY_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'

/** Calls `on` for each stdout line. Lines can hold the transcript: never log them. */
function lines(c: ChildProcess, on: (line: string) => void): void {
  let buf = ''
  c.stdout?.setEncoding('utf8') // a multi-byte character can straddle two chunks
  c.stdout?.on('data', (b: string) => {
    buf += b
    if (buf.length > 400_000) buf = ''
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const l = buf.slice(0, i); buf = buf.slice(i + 1); on(l) }
  })
}
/** The mic must close now. */
const stop = (c: ChildProcess) => { try { c.stdin?.end() } catch { /* gone */ } c.kill() }
/** Graceful: EOF lets act finish a paste's clipboard restore; SIGKILL only if it hangs. Never SIGTERM. */
const stopGraceful = (c: ChildProcess) => {
  try { c.stdin?.end() } catch { /* gone */ }
  const t = setTimeout(() => c.kill('SIGKILL'), 2000)
  t.unref()
  c.once('exit', () => clearTimeout(t))
}

export function dictationMainPlugin(d: { handle: IpcHandle }): DesktopPlugin {
  // Not on Windows/Linux, and not in e2e: nothing registers, nothing spawns.
  const live = process.platform === 'darwin' && process.env.BOATHOUSE_E2E !== '1'
  let actBins: ReturnType<typeof bundleBins> | null = null
  const toast = (text: string) => { if (Notification.isSupported()) nativeNote({ title: 'Boathouse', body: text, silent: true }).show() }
  const ctl = createDictationController({
    spawnAct: async (onExit) => {
      actBins ??= bundleBins('act', 'Dictation needs the local helper, and swiftc was not found.', 'Could not build the boathouse-act helper.')
      const c = spawn(await actBins.resolve(), [], { stdio: ['pipe', 'pipe', 'ignore'] })
      const waiting: ((r: ActReply | null) => void)[] = []
      lines(c, (l) => waiting.shift()?.(parseActLine(l)))
      c.stdin?.on('error', () => {})
      const gone = () => { for (const w of waiting.splice(0)) w(null); onExit() }
      c.on('exit', gone)
      c.on('error', gone)
      return {
        call: (m) => new Promise((res) => { if (!c.stdin?.writable) return res(null); waiting.push(res); c.stdin.write(`${JSON.stringify(m)}\n`) }),
        close: () => stopGraceful(c),
      }
    },
    // Its own child: the renderer's stt host (voice:appleSttSend) can never reach it.
    spawnStt: async (on, onExit) => {
      const c = spawn(await sttBins().resolve(), [], { stdio: ['pipe', 'pipe', 'ignore'] })
      lines(c, (l) => { const e = parseMicLine(l); if (e) on(e) })
      c.stdin?.on('error', () => {})
      c.on('exit', onExit)
      c.on('error', onExit)
      return { send: (k) => { if (c.stdin?.writable) c.stdin.write(sttFrame(k)) }, close: () => stop(c) }
    },
    // Terminal messages fall back to a notification when the pill is not running.
    show: (text) => { if (!notchStatus(text) && text && text !== 'Listening' && text !== 'Finishing') toast(text) },
    halted: () => state.halted || getHalted(), // a stop from the phone or API lands in state.halted, not the local file
    after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) },
  })

  let registered: string | null = null
  /** Registers the shortcut only while on; on failure the previous binding is put back. */
  const sync = (next: DictationPrefs): { ok: boolean; error?: string } => {
    if (!live) return { ok: true }
    const prev = registered
    if (prev) { globalShortcut.unregister(prev); registered = null }
    if (!next.on) { ctl.cancel(); return { ok: true } }
    let ok = false
    try { ok = globalShortcut.register(next.shortcut, () => ctl.press()) } catch { /* taken */ }
    if (ok) { registered = next.shortcut; return { ok: true } }
    if (prev) { try { if (globalShortcut.register(prev, () => ctl.press())) registered = prev } catch { /* gone */ } }
    return { ok: false, error: 'in use' }
  }

  return {
    ...dictationDesktop,
    shortcuts: () => {
      if (!live) return
      const first = sync(getDictation())
      if (!first.ok) console.error('[desktop] dictation shortcut:', first.error)
      const off = onStateChange(() => { if (state.halted) ctl.cancel() })
      // Sleep only cancels; there is no 'resume' listener because the screen may still be locked after wake. Only unlock-screen clears the lock.
      const lock = () => ctl.setLocked(true)
      const unlock = () => ctl.setLocked(false)
      const sleep = () => ctl.cancel()
      powerMonitor.on('lock-screen', lock)
      powerMonitor.on('suspend', sleep)
      powerMonitor.on('unlock-screen', unlock)
      return () => {
        off()
        powerMonitor.off('lock-screen', lock)
        powerMonitor.off('suspend', sleep)
        powerMonitor.off('unlock-screen', unlock)
        ctl.cancel()
        sync({ ...getDictation(), on: false })
      }
    },
    ipc: () => {
      const h = d.handle
      h('dictation:getSettings', () => getDictation())
      h('dictation:setSettings', (patch) => {
        const r = setDictation(patch, sync)
        return r.ok ? r : { ok: false, error: r.error, settings: getDictation() }
      })
      h('dictation:openAccessibility', async () => { if (process.platform === 'darwin') await shell.openExternal(ACCESSIBILITY_PANE) })
      return () => { for (const c of CHANNELS) ipcMain.removeHandler(c) }
    },
  }
}
