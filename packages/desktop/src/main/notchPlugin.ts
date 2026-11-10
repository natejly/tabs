import { execFile, spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, ipcMain, screen, type BrowserWindow } from 'electron'
import { notchDesktop } from '../renderer/src/plugins/notch'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { clickTarget } from './logic'
import { notchRun } from './runs'
import { onStateChange, state } from './state'
import { displayChoices, encodeTo, type NotchCommand, type NotchPrefs, type NotchState, type ToHelper } from '../renderer/src/lib/notch'
import { getNotch, setNotch } from './local-settings'
import { createNotchProc, type NotchProc } from './notchProc'
import { createBinaryResolver } from './sck'

const CHANNELS = ['notch:getSettings', 'notch:setSettings', 'notch:displays', 'notch:state', 'notch:reply']
const SWIFT = '/usr/bin/swift'
const BIN = 'boathouse-notch'
const run = promisify(execFile)

const makeBins = () => createBinaryResolver({
  shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', BIN)] : [join(__dirname, '../../resources/native', BIN)]).find(existsSync),
  out: join(app.getPath('userData'), 'bin', BIN),
  src: join(__dirname, '../../native/notch'),
  exists: existsSync,
  hasSwiftc: async () => { try { await run(SWIFT, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
  compile: async (pkg, dest) => {
    await run(SWIFT, ['build', '-c', 'release', '--package-path', pkg], { timeout: 180_000 })
    const binDir = String(await run(SWIFT, ['build', '-c', 'release', '--package-path', pkg, '--show-bin-path'], { timeout: 30_000, encoding: 'utf8' })).trim()
    copyFileSync(join(binDir, BIN), dest)
    chmodSync(dest, 0o755)
  },
  rename: renameSync,
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
  missing: 'The notch helper is not built and swift was not found.',
  buildError: 'Could not build the notch helper.',
})

let shown: NotchProc | null = null
/** Shows a status line in the pill. False when the helper is not running, so the caller can fall back to a notification. */
export function notchStatus(text: string): boolean {
  if (!shown?.running()) return false
  shown.send({ v: 1, op: 'status', text })
  return true
}

function wire(prefs: NotchPrefs): ToHelper {
  return { v: 1, op: 'settings', hideFullscreen: prefs.hideFullscreen, fallback: prefs.fallback, display: prefs.display }
}

/** Shows a transient line in the pill. False when the helper is not running, so the caller can fall back. */
export function notchFlash(text: string, ms: number): boolean {
  if (!shown?.running()) return false
  shown.send({ v: 1, op: 'flash', text, ms })
  return true
}

/** Notch main-process hooks. Enable spawns the helper when the pill is on; disable quits it. */
export function notchMainPlugin(d: {
  handle: (channel: string, fn: (...a: unknown[]) => unknown) => void
  getWindow: () => BrowserWindow | null
  navigate: (view: string) => void
}): DesktopPlugin {
  let proc: NotchProc | null = null
  let bins: ReturnType<typeof makeBins> | null = null
  let local: Pick<NotchState, 'voice' | 'meeting'> = { voice: { active: false, muted: false, level: [] }, meeting: { recording: false, transcribing: false, startedAt: null } }
  const push = () => proc?.send({ v: 1, op: 'state', ...local, run: notchRun(state) })
  const send = (ch: string, payload: unknown) => { const w = d.getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  const ensure = () => {
    if (proc) return proc
    bins ??= makeBins()
    const p = createNotchProc({
      spawn: (bin) => spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }),
      binary: () => bins!.resolve(),
      onRestart: () => p.send(wire(getNotch())),
      onCmd: (m) => {
        if (m.op === 'open' && m.id) return d.navigate(state.approvals.has(m.id) ? clickTarget({ agentId: '', approvalId: m.id }) : 'inbox')
        if (m.op !== 'ready') send('notch:cmd', m as NotchCommand)
      },
    })
    proc = p
    shown = p
    return p
  }
  return {
    ...notchDesktop,
    windows: () => {
      const p = ensure()
      if (getNotch().on) {
        void p.start().then(() => p.send(wire(getNotch()))).catch((e) => console.error('[desktop] notch:', e instanceof Error ? e.message : e))
      }
      const off = onStateChange(push)
      push()
      return () => { off(); const cur = p; if (proc === cur) proc = null; if (shown === cur) shown = null; void cur.stop() }
    },
    ipc: () => {
      const h = d.handle
      const live = () => proc
      h('notch:getSettings', () => getNotch())
      h('notch:setSettings', (patch) => {
        const prev = getNotch()
        const next = setNotch(patch)
        const p = live()
        if (p && prev.on !== next.on) {
          if (next.on) void p.start().then(() => p.send(wire(next))).catch((e) => console.error('[desktop] notch:', e instanceof Error ? e.message : e))
          else void p.stop()
        } else if (p && next.on) p.send(wire(next))
        return next
      })
      h('notch:displays', () => displayChoices(screen.getAllDisplays().map((s) => ({ id: s.id, internal: s.internal, bounds: s.bounds }))))
      h('notch:state', (s) => {
        const body = s as NotchState
        if (!body || typeof body !== 'object') return
        const { voice, meeting } = body
        if (!encodeTo({ v: 1, op: 'state', voice, meeting })) return
        local = { voice, meeting }
        push()
      })
      h('notch:reply', (text) => { if (typeof text === 'string') live()?.send({ v: 1, op: 'reply', text }) })
      return () => { for (const c of CHANNELS) ipcMain.removeHandler(c) }
    },
  }
}
