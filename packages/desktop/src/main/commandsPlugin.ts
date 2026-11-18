import { spawn } from 'node:child_process'
import { ipcMain, Notification, powerMonitor, shell, type BrowserWindow } from 'electron'
import { nativeNote } from './notify'
import { SEARCH_ENGINES } from '@boathouse/protocol'
import { commandsDesktop } from '../renderer/src/plugins/commands'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { createActClient, type ActChild } from './actProc'
import { bundleBins, createAppleSttHost } from './appleStt'
import { createCommandsHost, type CommandsHost, type HoldRoute } from './commands'
import { isOpenableExternally } from './external'
import type { IpcHandle } from './ipc'
import { getCommands, setCommands } from './local-settings'
import { notchFlash } from './notchPlugin'
import { serverToken, serverUrl } from './server'
import { onStateChange, state } from './state'

const CHANNELS = ['commands:getSettings', 'commands:setSettings', 'commands:status', 'commands:openAccessibility', 'commands:callActive']
const ACCESSIBILITY_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
const RESULT_MS = 3000

/** Instant commands: electron wiring only. The matcher, router and host live in commands.ts. */
export function commandsMainPlugin(d: { handle: IpcHandle; getWindow: () => BrowserWindow | null }): DesktopPlugin & { route: HoldRoute } {
  // Separate flags: a Mac that wakes to a locked screen must stay blocked until 'unlock-screen'.
  let screenLocked = false
  let suspended = false
  let live = false
  let bins: ReturnType<typeof bundleBins> | null = null

  const make = (): CommandsHost => {
    const act = createActClient({
      spawn: async (): Promise<ActChild> => {
        if (process.platform !== 'darwin' || process.env.BOATHOUSE_E2E === '1') throw new Error('unavailable')
        bins ??= bundleBins('act', 'Instant commands need the act helper, and swiftc was not found.', 'Could not build the boathouse-act helper.')
        const child = spawn(await bins.resolve(), [], { stdio: ['pipe', 'pipe', 'ignore'] })
        child.stdin?.on('error', () => {})
        return {
          write: (line) => { child.stdin?.write(line) },
          onLine: (cb) => {
            let buf = ''
            child.stdout?.on('data', (b: Buffer) => {
              buf += b.toString()
              if (buf.length > 1_000_000) buf = ''
              for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { cb(buf.slice(0, i)); buf = buf.slice(i + 1) }
            })
          },
          onExit: (cb) => { child.once('exit', cb); child.once('error', cb) },
          kill: () => { try { child.kill('SIGTERM') } catch { /* gone */ } },
        }
      },
    })
    // A separate speech helper instance: its events go only to the router, never the renderer.
    const stt = createAppleSttHost((e) => h.onStt(e))
    const h: CommandsHost = createCommandsHost({
      prefs: { get: getCommands, set: setCommands },
      act,
      stt: { open: () => stt.open(), send: (k) => stt.send(k), close: () => stt.close() },
      openUrl: async (url) => {
        if (!SEARCH_ENGINES.some((e) => url.startsWith(e.url)) || !isOpenableExternally(url)) return
        await shell.openExternal(url)
      },
      openAccessibility: async () => { if (process.platform === 'darwin') await shell.openExternal(ACCESSIBILITY_PANE) },
      audit: (body) => {
        // Best effort and not awaited. The row holds the kind and a fixed target only.
        void fetch(`${serverUrl()}/api/voice/command-audit`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${serverToken()}` },
          body: JSON.stringify(body),
        }).catch(() => console.error('[desktop] commands: audit failed'))
      },
      show: (text, ms) => {
        if (notchFlash(text, ms ?? RESULT_MS)) return
        // No pill: a silent notification, for result lines only (a held-key "Listening" has ms set).
        if (ms === undefined && Notification.isSupported()) nativeNote({ title: 'Boathouse', body: text, silent: true }).show()
      },
      clearShow: () => { notchFlash('', 0) },
      locked: () => screenLocked || suspended,
      halted: () => state.halted,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    })
    return h
  }

  let host = make()
  let wasHalted = state.halted
  onStateChange(() => {
    const now = state.halted
    if (live && now && !wasHalted) host.halt()
    wasHalted = now
  })

  // Stable for the voice plugin: a re-enable swaps the host underneath.
  // Inert while the plugin is off: a fresh host would otherwise report enabled().
  const route: HoldRoute = {
    down: () => { if (live) host.route.down() },
    up: (r) => { if (live) host.route.up(r); else r('up') },
    abort: () => host.route.abort(),
  }

  return {
    ...commandsDesktop,
    route,
    ipc: () => {
      for (const c of CHANNELS) d.handle(c, (...a: unknown[]) => host.handlers[c]!(...a))
      return () => { for (const c of CHANNELS) ipcMain.removeHandler(c) }
    },
    shortcuts: () => {
      live = true
      screenLocked = false
      suspended = false
      const lock = () => { screenLocked = true; host.route.abort() }
      const suspend = () => { suspended = true; host.route.abort() }
      const unlock = () => { screenLocked = false }
      const resume = () => { suspended = false }
      powerMonitor.on('lock-screen', lock)
      powerMonitor.on('suspend', suspend)
      powerMonitor.on('unlock-screen', unlock)
      powerMonitor.on('resume', resume)
      host.sync()
      return () => {
        live = false
        powerMonitor.removeListener('lock-screen', lock)
        powerMonitor.removeListener('suspend', suspend)
        powerMonitor.removeListener('unlock-screen', unlock)
        powerMonitor.removeListener('resume', resume)
        host.stop()
        host = make()
      }
    },
  }
}
