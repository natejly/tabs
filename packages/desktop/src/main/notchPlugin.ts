import { execFile, spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, ipcMain, screen, type BrowserWindow } from 'electron'
import { notchDesktop } from '../renderer/src/plugins/notch'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { clickTarget } from './logic'
import { onStateChange, state } from './state'
import { feedOptions, reconnectEvents, taps } from './events'
import { serverToken, serverUrl } from './server'
import { createThrottle, deriveCrew, dismiss, emptyTrack, nextExpiry, noteError, type CrewApproval, type CrewTask, type CrewTrack } from './notchCrew'
import { displayChoices, encodeTo, type NotchCommand, type NotchPrefs, type NotchState, type ToHelper } from '../renderer/src/lib/notch'
import type { Entry, PendingApproval, Task } from '@boathouse/protocol'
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
/** The dictation status line is up: the voice section reads 'Dictating'. */
let dictating = false
let push: (() => void) | null = null
/** Shows a status line in the pill. False when the helper is not running, so the caller can fall back to a notification. */
export function notchStatus(text: string): boolean {
  if (!shown?.running()) return false
  dictating = text !== ''
  shown.send({ v: 2, op: 'status', text })
  push?.()
  return true
}

function wire(prefs: NotchPrefs): ToHelper {
  return { v: 2, op: 'settings', hideFullscreen: prefs.hideFullscreen, fallback: prefs.fallback, display: prefs.display }
}

/** Shows a transient line in the pill. False when the helper is not running, so the caller can fall back. */
export function notchFlash(text: string, ms: number): boolean {
  if (!shown?.running()) return false
  shown.send({ v: 2, op: 'flash', text, ms })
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
  let local: Pick<NotchState, 'voice' | 'meeting'> = { voice: { mode: 'off' }, meeting: { recording: false, transcribing: false, startedAt: null } }
  // Live feed for the crew: lines, workers and approval titles. Small, and only read while the helper runs.
  const activity = new Map<string, string>()
  const tasks = new Map<string, CrewTask>()
  const approvals = new Map<string, CrewApproval>()
  let track: CrewTrack = emptyTrack()
  let expiry: NodeJS.Timeout | null = null
  const send = (ch: string, payload: unknown) => { const w = d.getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  const out = createThrottle((json) => proc?.sendLine(json), { now: Date.now, setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as NodeJS.Timeout) })
  const refresh = () => {
    if (!proc?.running()) return
    const r = deriveCrew(track, { live: state.live, halted: state.halted, agents: state.agents, runs: state.runs, activity, tasks, approvals, visibleChat: state.visibleChat, now: Date.now() })
    track = r.track
    const voice = local.voice.mode === 'off' && dictating ? { mode: 'dictating' as const } : local.voice
    const line = encodeTo({ v: 2, op: 'state', voice, meeting: local.meeting, crew: r.crew })
    if (line) out(line)
    if (expiry) { clearTimeout(expiry); expiry = null }
    const at = nextExpiry(track)
    if (at !== null) expiry = setTimeout(refresh, Math.max(250, at - Date.now() + 50))
  }
  push = refresh
  const call = async (path: string, body?: unknown): Promise<unknown> => {
    const res = await fetch(`${serverUrl()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(8000) })
    return res.ok ? res.json() : null
  }
  /** Stop one Bot: its live turn (the app's Stop path), or its running workers when no turn is live. */
  const stopBot = async (id: string) => {
    if (!state.agents.has(id)) return
    const r = (await call('/api/interrupt', { agentId: id })) as { hadActiveRun?: boolean } | null
    if (r?.hadActiveRun) return
    for (const t of [...tasks.entries()]) if (t[1].agentId === id && t[1].status === 'running') await call(`/api/tasks/${encodeURIComponent(t[0])}/cancel`).catch(() => null)
  }
  const onActivity = (id: string, line: string | null) => { if (line === null) activity.delete(id); else activity.set(id, line); refresh() }
  const onTask = (t: Task) => { if (t.status === 'running') tasks.set(t.id, { agentId: t.agentId, kind: t.kind, status: t.status, startedAt: t.startedAt }); else tasks.delete(t.id); refresh() }
  const onApprovals = (list: PendingApproval[]) => { approvals.clear(); for (const a of list) approvals.set(a.approvalId, { agentId: a.agentId, title: a.title }); refresh() }
  const onEntry = (e: Entry) => {
    const b = e.body
    if (b.kind === 'approval') { if (b.status === 'pending') approvals.set(b.approvalId, { agentId: e.agentId, title: b.title }); else approvals.delete(b.approvalId); refresh() }
    else if (b.kind === 'error') { track = noteError(track, e.agentId); refresh() }
  }
  const ensure = () => {
    if (proc) return proc
    bins ??= makeBins()
    const p = createNotchProc({
      spawn: (bin) => spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }),
      binary: () => bins!.resolve(),
      onRestart: () => { p.send(wire(getNotch())); out.reset(); refresh() },
      onCmd: (m) => {
        if (m.op === 'open' && m.id) return d.navigate(clickTarget({ agentId: approvals.get(m.id)?.agentId ?? '' }))  // the chat holding the pending card
        if (m.op === 'openInbox') return d.navigate(clickTarget({ agentId: [...approvals.values()][0]?.agentId ?? '' })) // op name is the native helper's wire word; it opens the chat of the first pending approval
        if (m.op === 'openBot') { track = dismiss(track, m.id); refresh(); return d.navigate(`chat:${m.id}`) }
        if (m.op === 'stopBot') return void stopBot(m.id).catch((e) => console.error('[desktop] notch stop:', e instanceof Error ? e.message : e))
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
        void p.start().then(() => { p.send(wire(getNotch())); out.reset(); refresh() }).catch((e) => console.error('[desktop] notch:', e instanceof Error ? e.message : e))
      }
      const off = onStateChange(refresh)
      taps.activity.add(onActivity); taps.task.add(onTask); taps.approvals.add(onApprovals); taps.entry.add(onEntry)
      feedOptions.activity = () => getNotch().on
      if (getNotch().on) reconnectEvents() // a stream opened before this plugin enabled has no activity line
      refresh()
      return () => { off(); taps.activity.delete(onActivity); taps.task.delete(onTask); taps.approvals.delete(onApprovals); taps.entry.delete(onEntry); feedOptions.activity = () => false; if (expiry) clearTimeout(expiry); push = null; const cur = p; if (proc === cur) proc = null; if (shown === cur) shown = null; void cur.stop() }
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
          if (next.on) void p.start().then(() => { p.send(wire(next)); out.reset(); refresh() }).catch((e) => console.error('[desktop] notch:', e instanceof Error ? e.message : e))
          else void p.stop()
          reconnectEvents() // the activity line is requested only while the notch is on
        } else if (p && next.on) p.send(wire(next))
        return next
      })
      h('notch:displays', () => displayChoices(screen.getAllDisplays().map((s) => ({ id: s.id, internal: s.internal, bounds: s.bounds }))))
      h('notch:state', (s) => {
        const body = s as NotchState
        if (!body || typeof body !== 'object') return
        const { voice, meeting } = body
        if (!encodeTo({ v: 2, op: 'state', voice, meeting, crew: [] })) return
        local = { voice, meeting }
        refresh()
      })
      h('notch:reply', (text) => { if (typeof text === 'string') live()?.send({ v: 2, op: 'reply', text }) })
      return () => { for (const c of CHANNELS) ipcMain.removeHandler(c) }
    },
  }
}
