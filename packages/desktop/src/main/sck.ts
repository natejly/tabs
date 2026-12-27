/**
 * macOS system-audio capture (capability slot `audio-capture`, provider `sck`).
 *
 * The helper is native/sck/main.swift (ScreenCaptureKit). It streams `[u32 LE len][s16le mono 48k PCM]` frames on stdout
 * and prints `READY` / `ERR <sentence>` on stderr.
 * Build: `pnpm --filter @boathouse/desktop build:sck` (also part of `build`, darwin only) compiles it with swiftc to
 * resources/native/boathouse-sck (gitignored).
 * Lookup (binaryPath in meetings.ts): packaged -> process.resourcesPath/bin/boathouse-sck (staged by scripts/package.mjs); dev -> resources/native next to
 * the package; otherwise, on darwin with swiftc, it is compiled on first use into <userData>/bin/boathouse-sck.
 * This module has no electron import so it is unit-testable with a fake child process.
 */
import type { ChildProcess } from 'node:child_process'
import { FrameParser } from './pcmFrames'

export const SAMPLE_RATE = 48000
export const STOPPED = 'The system audio helper stopped unexpectedly.'

export type Spawn = (bin: string) => ChildProcess
export interface SckDeps {
  spawn: Spawn
  /** Resolves the helper binary path, building it if needed; throws a plain sentence on failure. */
  binary: () => Promise<string>
  onFrame: (f: { sampleRate: number; pcm: Buffer }) => void
  onError: (message: string) => void
  readyTimeoutMs?: number
  killAfterMs?: number
}

export function createSck(d: SckDeps) {
  let child: ChildProcess | null = null
  let cancel: (() => void) | null = null // set while the helper is being found or built, which can take minutes

  const running = () => child !== null || cancel !== null
  async function start(): Promise<void> {
    if (running()) throw new Error('System audio capture is already running.')
    let mine!: () => void
    const stopped = new Promise<never>((_, reject) => { mine = cancel = () => reject(new Error('Capture was stopped.')) })
    let bin: string
    try { bin = await Promise.race([d.binary(), stopped]) } finally { if (cancel === mine) cancel = null }
    const p = d.spawn(bin)
    child = p
    const parser = new FrameParser((pcm) => { if (pcm.length % 2 === 0) d.onFrame({ sampleRate: SAMPLE_RATE, pcm }) }) // s16 frames are even-sized; a torn one would throw in the renderer
    return new Promise<void>((resolve, reject) => {
      let ready = false
      let err = ''
      const timer = setTimeout(() => { fail('The system audio helper did not start in time.'); stop() }, d.readyTimeoutMs ?? 10_000)
      const fail = (m: string) => { clearTimeout(timer); if (ready) d.onError(m); else reject(new Error(m)) }
      let line = ''
      p.stderr?.on('data', (b: Buffer) => {
        line += b.toString()
        let i
        while ((i = line.indexOf('\n')) >= 0) {
          const l = line.slice(0, i).trim()
          line = line.slice(i + 1)
          if (l === 'READY' && !ready) { ready = true; clearTimeout(timer); resolve() }
          else if (l.startsWith('ERR ')) err = l.slice(4)
        }
      })
      p.stdout?.on('data', (b: Buffer) => {
        try { parser.push(b) } catch (e) { d.onError((e as Error).message); stop() }
      })
      p.on('error', (e) => { if (child === p) child = null; fail(`Could not start the system audio helper: ${e.message}`) })
      p.on('exit', () => {
        if (child === p) child = null
        if (stopping.has(p)) { clearTimeout(timer); if (!ready) reject(new Error('Capture was stopped.')); return }
        fail(err || STOPPED)
      })
    })
  }

  const stopping = new WeakSet<ChildProcess>()
  async function stop(): Promise<void> {
    cancel?.()
    cancel = null
    const p = child
    if (!p) return
    stopping.add(p)
    child = null
    await new Promise<void>((resolve) => {
      let done = false
      const fin = () => { if (!done) { done = true; clearTimeout(t); resolve() } }
      const t = setTimeout(() => { p.kill('SIGKILL'); fin() }, d.killAfterMs ?? 2000)
      p.once('exit', fin)
      p.kill('SIGTERM')
    })
  }

  /** `running` = a start would be refused. */
  return { start, stop, running }
}

export interface BinDeps {
  /** Prebuilt helper locations that exist, in order of preference. */
  shipped: () => string | undefined
  out: string
  src: string
  exists: (p: string) => boolean
  hasSwiftc: () => Promise<boolean>
  /** Runs swiftc src -> dest (an argv, never a shell string; with a timeout). */
  compile: (src: string, dest: string) => Promise<void>
  rename: (from: string, to: string) => void
  mkdir: (dir: string) => void
  /** Replaces the default "not built" sentence. */
  missing?: string
  /** Replaces the default compile-failure sentence. */
  buildError?: string
}
const NOT_BUILT = 'System audio capture is not available: the helper is not built and swiftc was not found.'
const BUILD_FAIL = 'Could not build the system audio helper.'

/**
 * Finds the helper, or compiles the repo source ONCE into `out` (userData/bin). The compile goes to a temp name and is renamed,
 * so a killed or failed build never leaves a half-written binary that later runs would trust. Concurrent callers share one build.
 */
export function createBinaryResolver(d: BinDeps) {
  let building: Promise<string> | null = null
  const built = () => d.shipped() ?? (d.exists(d.out) ? d.out : undefined)
  const build = async (): Promise<string> => {
    if (!d.exists(d.src) || !(await d.hasSwiftc())) throw new Error(d.missing ?? NOT_BUILT)
    d.mkdir(d.out.slice(0, d.out.lastIndexOf('/')))
    const tmp = `${d.out}.building`
    try { await d.compile(d.src, tmp) } catch { throw new Error(d.buildError ?? BUILD_FAIL) }
    d.rename(tmp, d.out)
    return d.out
  }
  return {
    /** Cheap probe: never compiles. */
    available: async () => !!built() || ((await d.hasSwiftc()) && d.exists(d.src)),
    resolve: async (): Promise<string> => {
      const b = built()
      if (b) return b
      building ??= build().finally(() => { building = null })
      return building
    },
  }
}

/**
 * Who holds the microphone (one key per page: two windows can each run a meeting). While any of them records: hold a sleep blocker.
 * While any holds it, recording or paused: ask before the window closes. `ask` resolves true to keep the meeting.
 */
export function createRecordingGuard<W, K>(d: {
  block: () => number
  unblock: (id: number) => void
  ask: (win: W, paused: boolean) => Promise<boolean>
  /** Tells these recorders to stop and ends the helper. Resolving proves nothing about the microphone: only each recorder's own set(who, false) does. `only` as in onClose. */
  stopCapture: (who: K[], only?: K) => Promise<void>
  /** That proof did not come in time: tell the owner. The window stays open. */
  failed: (win: W) => Promise<void>
  confirmMs?: number
}) {
  const mics = new Map<K, 'recording' | 'paused'>()
  const waiting = new Set<() => void>()
  const closing = new Map<W, Promise<boolean>>()
  let id: number | null = null
  const holders = (only?: K) => [...mics.keys()].filter((k) => only === undefined || k === only)
  const changed = () => {
    const on = [...mics.values()].includes('recording')
    if (on && id === null) id = d.block()
    if (!on && id !== null) { d.unblock(id); id = null }
    for (const f of [...waiting]) f()
  }
  async function close(win: W, only?: K): Promise<boolean> {
    if (await d.ask(win, holders(only).every((k) => mics.get(k) === 'paused'))) return true
    const off = new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => { clearTimeout(t); waiting.delete(check); resolve(ok) }
      const check = () => { if (!holders(only).length) done(true) }
      const t = setTimeout(() => done(false), d.confirmMs ?? 5000)
      waiting.add(check)
      check() // it may have ended while the question was open
    })
    const [ok] = await Promise.all([off, d.stopCapture(holders(only), only).catch(() => {})])
    if (ok) return false
    await d.failed(win)
    return true
  }
  return {
    /** `false` = every track of this page is released. A paused meeting keeps its microphone open. */
    set(who: K, state: boolean | 'paused') {
      if (state) mics.set(who, state === 'paused' ? 'paused' : 'recording')
      else mics.delete(who)
      changed()
    },
    clear() { mics.clear(); changed() },
    holds: (who: K) => mics.has(who),
    /** Returns true when the close should be prevented. `only`: closing this window ends that page's meeting and no other; without it, every one. A second close of the same window while the first is being answered shares its answer. */
    onClose: async (win: W, only?: K): Promise<boolean> => {
      const open = closing.get(win)
      if (open || !holders(only).length) return open ?? false
      const p = close(win, only).finally(() => { closing.delete(win) })
      closing.set(win, p)
      return p
    },
  }
}
