// Talk mode's native helpers: fn (Globe) push-to-talk and the on-device "Hey Tabby" listener. Parsers live in ptt.ts and wake.ts so tests never spawn a process.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { app, type BrowserWindow } from 'electron'
import { createPttController, PTT_STDIO } from './ptt'
import { createBinaryResolver } from './sck'
import { createWakeGuard, parseWakeLine } from './wake'

const run = promisify(execFile)
const SWIFTC = '/usr/bin/swiftc' // fixed path: a PATH entry must not decide what compiles our helper
/** Where fn cannot be seen (no Input Monitoring grant), this global shortcut toggles push-to-talk instead: press to talk, press again to send. */
export const PTT_FALLBACK = 'Control+Option+Space'

interface Shortcuts { register(accel: string, cb: () => void): boolean; unregister(accel: string): void }

const resolver = (exe: string, srcName: string, missing: string, buildError: string, after?: (from: string, dest: string) => void) => createBinaryResolver({
  shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', exe)] : [join(__dirname, '../../resources/native', exe)]).find(existsSync),
  out: join(app.getPath('userData'), 'bin', exe),
  src: join(__dirname, '../../native', srcName, 'main.swift'),
  exists: existsSync,
  hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
  compile: async (from, dest) => { await run(SWIFTC, ['-O', '-swift-version', '5', from, '-o', dest], { timeout: 120_000 }); after?.(from, dest) },
  rename: renameSync,
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
  missing, buildError,
})

function lines(stream: NodeJS.ReadableStream | null, onLine: (s: string) => void) {
  if (!stream) return
  let buf = ''
  stream.on('data', (c: Buffer) => {
    buf += c.toString()
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).replace(/\r$/, '')
      buf = buf.slice(i + 1)
      if (line) onLine(line)
    }
  })
}

/** Starts nothing by itself: the fn helper (which asks for Input Monitoring) only while a push-to-talk call is open, the wake listener only when `setWake(true)`. */
export function startTalkInput(d: { getWindow: () => BrowserWindow | null; shortcut: Shortcuts }) {
  const send = (ch: string, payload: unknown) => { const w = d.getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  if (process.env.BOATHOUSE_E2E === '1' || process.platform !== 'darwin') return { mode: (): 'fn' | 'shortcut' => 'shortcut', setPtt(_on: boolean) {}, setWake(_on: boolean) {}, setBlocked(_on: boolean) {}, stop() {} }
  const pttBins = resolver('boathouse-ptt', 'ptt', 'Push-to-talk needs the fn helper, and swiftc was not found. Use the fallback shortcut.', 'Could not build the boathouse-ptt helper.')
  // A real app bundle: TCC reads its Info.plist. A bare binary is blamed on the parent app and aborts without a speech-usage string.
  const wakeExe = 'boathouse-wake.app/Contents/MacOS/boathouse-wake'
  const wakeBins = resolver(wakeExe, 'wake', 'The wake phrase needs the local helper, and swiftc was not found.', 'Could not build the boathouse-wake helper.',
    (from, dest) => copyFileSync(join(dirname(from), 'Info.plist'), join(dirname(dest), '..', 'Info.plist')))
  let pttChild: ChildProcess | null = null
  let wakeChild: ChildProcess | null = null
  let wakeArmed = false
  let closed = false
  let wantPtt = false
  const ptt = createPttController({
    onPhase: (p) => send('talk:ptt', p),
    register: (accel) => { try { return d.shortcut.register(accel, () => ptt.shortcutFired()) } catch { return false } },
    unregister: (accel) => { try { d.shortcut.unregister(accel) } catch { /* already gone */ } },
  })
  const stopChild = (c: ChildProcess | null) => { if (!c) return; try { c.kill('SIGTERM') } catch { /* already gone */ } }
  const stopWake = () => { stopChild(wakeChild); wakeChild = null; if (wakeArmed) { wakeArmed = false; send('talk:wake-state', { armed: false }) } }

  async function startPtt() {
    if (pttChild) return
    let bin: string
    try { bin = await pttBins.resolve() } catch { if (wantPtt) ptt.armShortcut(PTT_FALLBACK); return }
    if (closed || !wantPtt || pttChild) return
    const child = spawn(bin, [], { stdio: PTT_STDIO }) // open stdin pipe: the helper exits on EOF when we die
    pttChild = child
    lines(child.stderr, (line) => { ptt.line(line); if (line.trim() === 'NEED_INPUT' || line.startsWith('ERR')) ptt.armShortcut(PTT_FALLBACK) })
    child.once('exit', () => { if (pttChild === child) { pttChild = null; if (!closed) ptt.armShortcut(PTT_FALLBACK) } })
  }
  async function startWake() {
    if (wakeChild || closed) return
    let bin: string
    try { bin = await wakeBins.resolve() } catch (e) { send('talk:wake-state', { armed: false, reason: e instanceof Error ? e.message : 'The wake phrase helper is not available.' }); return }
    if (closed || wakeChild) return
    const child = spawn(bin, [], { stdio: PTT_STDIO })
    wakeChild = child
    lines(child.stderr, (line) => {
      const ev = parseWakeLine(line)
      if (!ev) return
      if (ev.kind === 'armed') { wakeArmed = true; send('talk:wake-state', { armed: true }) }
      if (ev.kind === 'wake' && guard.heard()) send('talk:wake', true)
      if (ev.kind === 'need') {
        wakeArmed = false
        send('talk:wake-state', { armed: false, reason: ev.why === 'mic' ? 'The wake phrase needs the microphone. Allow it in System Settings, then turn this on again.'
          : ev.why === 'speech' ? 'The wake phrase needs on-device speech recognition. Allow it in System Settings, then turn this on again.'
            : 'This Mac cannot recognize speech on device, so the wake phrase stays off. Audio is not sent anywhere.' })
      }
    })
    child.once('exit', () => { if (wakeChild === child) { wakeChild = null; wakeArmed = false; send('talk:wake-state', { armed: false }) } })
  }
  const guard = createWakeGuard({ start: () => void startWake(), stop: stopWake })
  const stopPtt = () => { ptt.stop(); stopChild(pttChild); pttChild = null }
  return {
    mode: () => ptt.mode(),
    setPtt(on: boolean) { wantPtt = on; if (on) void startPtt(); else stopPtt() },
    setWake(on: boolean) { guard.want(on) },
    /** Locked, asleep or halted: the wake helper stops and a phrase is ignored until this is false again. */
    setBlocked(on: boolean) { guard.block(on) },
    stop() { closed = true; stopPtt(); stopWake() },
  }
}
