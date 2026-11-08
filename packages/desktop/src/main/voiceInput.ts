// Native fn-key and wake-word helpers. Parsers live in ptt.ts and wake.ts so tests never spawn a process.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { app, type BrowserWindow } from 'electron'
import { getVoice } from './local-settings'
import { createPttController, PTT_STDIO } from './ptt'
import { createBinaryResolver } from './sck'
import { parseWakeLine } from './wake'
import type { ShortcutApi } from './voice'
import type { HoldRoute } from './commands'

const run = promisify(execFile)
const SWIFTC = '/usr/bin/swiftc'

export function helper(bin: string, srcName: string, missing: string) {
  const src = join(__dirname, '../../native', srcName, 'main.swift')
  return createBinaryResolver({
    shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', bin)] : [join(__dirname, '../../resources/native', bin)]).find(existsSync),
    out: join(app.getPath('userData'), 'bin', bin),
    src,
    exists: existsSync,
    hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
    compile: async (from, dest) => { await run(SWIFTC, ['-O', '-swift-version', '5', from, '-o', dest], { timeout: 120_000 }) },
    rename: renameSync,
    mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
    missing,
    buildError: `Could not build the ${bin} helper.`,
  })
}

function lines(stream: NodeJS.ReadableStream | null, onLine: (s: string) => void) {
  if (!stream) return
  let buf = ''
  stream.on('data', (c: Buffer) => {
    buf += c.toString()
    let i = buf.indexOf('\n')
    while (i >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '')
      buf = buf.slice(i + 1)
      if (line) onLine(line)
      i = buf.indexOf('\n')
    }
  })
}

export function startVoiceInput(d: { getWindow: () => BrowserWindow | null; shortcut: ShortcutApi; holdRoute?: HoldRoute }) {
  const send = (ch: string, payload: unknown) => { const w = d.getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload) }
  if (process.env.BOATHOUSE_E2E === '1' || process.platform !== 'darwin') {
    return { mode: (): 'fn' | 'shortcut' => 'shortcut', armed: () => false, sync() {}, stop() {} }
  }
  const pttBins = helper('boathouse-ptt', 'ptt', 'Push-to-talk needs the fn helper, and swiftc was not found. Use the fallback shortcut.')
  // A real app bundle: TCC reads its Info.plist. A bare binary is blamed on the parent app and aborts without a speech-usage string.
  const wakeExe = 'boathouse-wake.app/Contents/MacOS/boathouse-wake'
  const wakeBins = createBinaryResolver({
    shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', wakeExe)] : [join(__dirname, '../../resources/native', wakeExe)]).find(existsSync),
    out: join(app.getPath('userData'), 'bin', wakeExe),
    src: join(__dirname, '../../native/wake/main.swift'),
    exists: existsSync,
    hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
    compile: async (from, dest) => {
      await run(SWIFTC, ['-O', '-swift-version', '5', from, '-o', dest], { timeout: 120_000 })
      copyFileSync(join(dirname(from), 'Info.plist'), join(dirname(dest), '..', 'Info.plist'))
    },
    rename: renameSync,
    mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
    missing: 'The wake word needs the local helper, and swiftc was not found.',
    buildError: 'Could not build the boathouse-wake helper.',
  })
  let pttChild: ChildProcess | null = null
  let wakeChild: ChildProcess | null = null
  let wakeArmed = false
  let closed = false
  const ptt = createPttController({
    onPhase: (p) => {
      // Only a held fn reaches the router. The shortcut fallback is a toggle with no held key, so it never does.
      const route = d.holdRoute
      if (!route || ptt.mode() !== 'fn') { send('voice:ptt', p); return }
      if (p === 'down') { route.down(); send('voice:ptt', 'down') } else route.up((r) => send('voice:ptt', r))
    },
    register: (accel) => { try { return d.shortcut.register(accel, () => ptt.shortcutFired()) } catch { return false } },
    unregister: (accel) => { try { d.shortcut.unregister(accel) } catch { /* already gone */ } },
  })

  const stopChild = (c: ChildProcess | null) => { if (!c) return; try { c.kill('SIGTERM') } catch { /* already gone */ } }
  const stopWake = () => { stopChild(wakeChild); wakeChild = null; if (wakeArmed) { wakeArmed = false; send('voice:wake-state', { armed: false }) } }

  async function startPtt() {
    if (pttChild) return
    let bin: string
    try { bin = await pttBins.resolve() } catch { ptt.armShortcut(getVoice().pttShortcut); return }
    const child = spawn(bin, [], { stdio: PTT_STDIO }) // open stdin pipe: the helper exits on EOF when we die
    pttChild = child
    lines(child.stderr, (line) => {
      ptt.line(line)
      if (parseNeed(line)) ptt.armShortcut(getVoice().pttShortcut)
    })
    child.once('exit', () => {
      if (pttChild === child) pttChild = null
      d.holdRoute?.abort()
      if (!closed) ptt.armShortcut(getVoice().pttShortcut)
    })
  }
  async function startWake() {
    if (wakeChild || !getVoice().wake) return
    let bin: string
    try { bin = await wakeBins.resolve() } catch (e) { send('voice:wake-state', { armed: false, reason: e instanceof Error ? e.message : 'The wake word helper is not available.' }); return }
    const child = spawn(bin, [], { stdio: PTT_STDIO }) // open stdin pipe: the helper exits on EOF when we die
    wakeChild = child
    lines(child.stderr, (line) => {
      const ev = parseWakeLine(line)
      if (!ev) return
      if (ev.kind === 'armed') { wakeArmed = true; send('voice:wake-state', { armed: true }) }
      if (ev.kind === 'wake') send('voice:wake', true)
      if (ev.kind === 'need') {
        wakeArmed = false
        const reason = ev.why === 'mic' ? 'The wake word needs the microphone. Allow it in System Settings, then turn this on again.'
          : ev.why === 'speech' ? 'The wake word needs on-device speech recognition. Allow it in System Settings, then turn this on again.'
            : 'This Mac cannot recognize speech on device, so the wake word stays off. Audio is not sent anywhere.'
        send('voice:wake-state', { armed: false, reason })
      }
    })
    child.once('exit', () => { if (wakeChild === child) { wakeChild = null; wakeArmed = false; send('voice:wake-state', { armed: false }) } })
  }
  void startPtt()
  if (getVoice().wake) void startWake()

  return {
    mode: () => ptt.mode(),
    armed: () => wakeArmed,
    sync() {
      if (ptt.mode() === 'shortcut') ptt.armShortcut(getVoice().pttShortcut)
      if (getVoice().wake) void startWake()
      else stopWake()
    },
    stop() { closed = true; d.holdRoute?.abort(); ptt.stop(); stopChild(pttChild); pttChild = null; stopWake() },
  }
}

function parseNeed(line: string): boolean {
  const s = line.trim()
  return s === 'NEED_INPUT' || s.startsWith('ERR')
}
