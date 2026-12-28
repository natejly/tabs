import { SETTINGS_PATHS } from '@tabs/protocol'
import { log } from '../../log.js';
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { BoxState } from '@tabs/protocol'
import type { ExecArgvOpts, ExecOpts, ExecResult, Sandbox, SandboxProc } from '../../slots.js'
import { recordError } from '../../errors.js'
import { foregroundLaunch, stopInBox } from '../../jobs.js'
import { Capture, errMsg } from '../../util.js'
import { real } from '../claude-code/realpath.js'
import { ComputerOff } from './off.js'
import { dockerBackend, spawnCli, wrapBackend, type ComputerBackend } from './backend.js'

export interface BoxSpawnOpts {
  onStdout(s: string): void
  onStderr?(s: string): void
}

export const BOX_HOME = '/home/box'
export const COPY_FILE_MAX = 100 * 1_048_576, COPY_CALL_MAX = 500 * 1_048_576

/** The browser user's private places: its home (profile, sealed login copy), the old in-home profile, and the RAM-backed cookie store (Default/Cookies* are links into it). */
const PRIVATE = ['/home/chrome', `${BOX_HOME}/.chrome-profile`, '/dev/shm/chrome-net']
export class PrivatePathError extends Error {}
const within = (abs: string, root: string) => abs === root || abs.startsWith(`${root}/`)
const normBox = (p: string): string => {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) throw new Error('Give a file path')
  const raw = p.trim()
  return path.posix.normalize(raw === '~' || raw.startsWith('~/') ? BOX_HOME + raw.slice(1) : raw.startsWith('/') ? raw : `${BOX_HOME}/${raw}`)
}
/** Is this the browser's private data? The ONE guard every path out of the box goes through (copyOut, deliver, file tools). */
export const isPrivateBoxPath = (p: string): boolean => { try { const abs = normBox(p); return PRIVATE.some((r) => within(abs, r)) } catch { return false } }

/** Absolute, normalized path inside the box home or /tmp; `~/x` and relative paths mean the home. Throws an owner-readable Error otherwise. */
export function boxPath(p: string): string {
  const abs = normBox(p)
  if (PRIVATE.some((r) => within(abs, r))) throw new PrivatePathError(`"${p}" is the browser's private data and cannot be copied out`)
  if (!within(abs, BOX_HOME) && !within(abs, '/tmp')) throw new Error(`"${p}" is outside the box home (${BOX_HOME}) and /tmp, so it cannot be copied out`)
  return abs.length > 1 && abs.endsWith('/') ? abs.slice(0, -1) : abs
}

const READ_MAX = 5 * 1_048_576
/** Rejects with "Cancelled" when `signal` fires; the underlying promise keeps going (it is shared). */
const raceAbort = <T>(p: Promise<T>, signal: AbortSignal): Promise<T> => new Promise<T>((res, rej) => {
  if (signal.aborted) return rej(new Error('Cancelled'))
  const on = () => rej(new Error('Cancelled'))
  signal.addEventListener('abort', on, { once: true })
  p.then(res, rej).finally(() => signal.removeEventListener('abort', on))
})

export const boxName = (agentId: string): string => `boathouse-box-${agentId}`
const legacyBoxName = (agentId: string): string => `grokbot-box-${agentId}`
/** The browser's home (profile, with any imported logins) is its own volume, mounted only for the `chrome` user's 0700 directory. */
export const chromeVolume = (agentId: string): string => `${boxName(agentId)}-chrome`
const isDisplay = (img: string) => img.startsWith('boathouse-box-display:') || img.startsWith('grokbot-box-display:')
const BOX_PREFIXES = ['boathouse-box-', 'grokbot-box-']
const boxId = (n: string): string => { const p = BOX_PREFIXES.find((x) => n.startsWith(x)); return p ? n.slice(p.length) : n }

export interface RunOpts {
  input?: string
  signal?: AbortSignal
  killAfterMs?: number
  onChunk?: (s: string) => void
  /** Characters of output to keep (default 100,000; the middle goes first, and the result says `cut`). For callers that read the output as data. */
  maxOutput?: number
  /**
   * For a command the caller ends itself: killing the CLI ends only our side of an `exec`, the program stays in the box. With this, `signal` ends the wait at once with
   * the output so far and leaves the CLI running (up to `killAfterMs`). `line` gets each line of stderr until it answers true (that line is not output), `closed` runs when the CLI has ended.
   */
  own?: { line(s: string): boolean; closed(): void }
}
export interface RunResult {
  stdout: string
  stderr: string
  /** stdout+stderr interleaved in arrival order, capped. */
  combined: string
  code: number | null
  cut?: boolean
}

export type DockerFn = (args: string[], o?: RunOpts) => Promise<RunResult>
/** Like DockerFn but stdout stays raw bytes; stops (and reports `truncated`) once more than `maxBytes` arrive. */
export type DockerBinFn = (args: string[], o: { maxBytes: number; signal?: AbortSignal; killAfterMs?: number }) => Promise<{ stdout: Buffer; stderr: string; code: number | null; truncated: boolean }>

const bytesCli = (bin: string): DockerBinFn => (args, o) =>
  new Promise((resolve, reject) => {
    const child = spawnCli(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let n = 0, truncated = false, stderr = ''
    child.stdout.on('data', (b: Buffer) => {
      n += b.length
      if (n > o.maxBytes) { truncated = true; child.kill('SIGKILL'); return }
      chunks.push(b)
    })
    child.stderr.on('data', (b: Buffer) => { if (stderr.length < 4000) stderr += b.toString('utf8') })
    const kill = () => child.kill('SIGKILL')
    const timer = o.killAfterMs ? setTimeout(kill, o.killAfterMs) : undefined
    o.signal?.addEventListener('abort', kill, { once: true })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', kill)
      resolve({ stdout: truncated ? Buffer.alloc(0) : Buffer.concat(chunks), stderr, code, truncated })
    })
  })

/**
 * Run in the box with the resolved path as $1: tar of that one path without following a symlink at the end (a swapped-in link
 * is archived as a link, which the reader refuses), then a re-check that no directory on the way turned into a link meanwhile.
 */
const TAR = 'p="$1"; tar -C / -cf - -- "${p#/}"; rc=$?; [ "$(readlink -f -- "$p")" = "$p" ] || { echo "path changed while copying" >&2; exit 97; }; exit $rc'

/** The single regular file inside a tar stream; metadata entries (long names, pax) are skipped. Throws for links, devices and folders. */
export function untar1(tar: Buffer, max: number): Buffer {
  const octal = (b: Buffer) => (b[0]! & 0x80 ? Number(b.readBigUInt64BE(b.length - 8) & 0x7fffffffffffffffn) : parseInt(b.toString('latin1').replace(/\0.*$/, '').trim() || '0', 8))
  for (let at = 0; at + 512 <= tar.length; ) {
    const h = tar.subarray(at, at + 512)
    if (h.every((x) => x === 0)) break
    const type = String.fromCharCode(h[156] || 48), size = octal(h.subarray(124, 136))
    at += 512
    if (type === 'L' || type === 'K' || type === 'x' || type === 'g') { at += Math.ceil(size / 512) * 512; continue }
    if (type !== '0') throw new Error('not a regular file (it changed while copying)')
    if (size > max) throw new Error('too large')
    if (at + size > tar.length) throw new Error('short copy')
    return Buffer.from(tar.subarray(at, at + size))
  }
  throw new Error('nothing was copied')
}

/** Run in the box: one line, `file <bytes>` for a plain regular file, else why not. A path that changes under readlink -f has a symlink somewhere in it. */
const PROBE = 'p="$1"; [ -e "$p" ] || { echo missing; exit 0; }; [ "$(readlink -f -- "$p")" = "$p" ] || { echo link; exit 0; }; [ -f "$p" ] || { echo notfile; exit 0; }; echo "file $(stat -c %s -- "$p")"'

function namedCli(bin: string, missing: string): DockerFn {
  return (args, o = {}) => new Promise((resolve, reject) => {
    const child = spawnCli(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const out = new Capture(o.maxOutput), err = new Capture(o.maxOutput), both = new Capture(o.maxOutput)
    const feed = (cap: Capture) => (s: string) => {
      cap.push(s)
      both.push(s)
      o.onChunk?.(both.recent())
    }
    const { own } = o, toErr = feed(err)
    let held: string | undefined = own && '' // stderr up to the line `own` waits for; the CLI can print a warning of its own before it
    const lines = (s: string) => {
      held += s
      for (let nl; held !== undefined && (nl = held.indexOf('\n') + 1); ) {
        const line = held.slice(0, nl), rest = held.slice(nl), ours = own!.line(line.slice(0, -1))
        held = ours ? undefined : rest
        if (!ours) toErr(line); else if (rest) toErr(rest)
      }
    }
    child.stdout.setEncoding('utf8').on('data', feed(out)) // a character can be split between two chunks
    child.stderr.setEncoding('utf8').on('data', (s: string) => (held === undefined ? toErr(s) : lines(s)))
    const kill = () => child.kill('SIGKILL')
    const timer = o.killAfterMs ? setTimeout(kill, o.killAfterMs) : undefined
    const settle = (code: number | null) => resolve({ stdout: out.toString(), stderr: err.toString(), combined: both.toString(), code, ...(both.cut ? { cut: true } : {}) })
    const stop = own ? () => settle(null) : kill
    o.signal?.addEventListener('abort', stop, { once: true })
    child.on('error', (e) => {
      own?.closed()
      reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error(missing) : e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', stop)
      if (held) toErr(held)
      settle(code)
      own?.closed()
    })
    child.stdin.on('error', () => {})
    child.stdin.end(o.input ?? '')
  })
}

export const dockerCli = namedCli('docker', `Docker is not installed. Open ${SETTINGS_PATHS.botComputerSetup} to set up Bot computers.`)
export const containerCli = namedCli('container', `Apple containers are not installed. Open ${SETTINGS_PATHS.botComputerSetup} to set up Bot computers.`)

/** H9: container hardening flags. The only host mounts are the folders plugins ask for (`boxMounts`: the Bot's files folder), and no env passthrough (no -e). */
// Every capability is dropped; the few the one-time root provisioning needs (chown the volumes, read through their modes, signal the other users' processes, switch users) come back.
// Memory and CPU are capped on the run line, the process count here.
export const HARDENING_FLAGS = [
  '--security-opt', 'no-new-privileges', '--pids-limit', '512', '--cap-drop', 'ALL',
  ...['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETUID', 'SETGID', 'KILL'].flatMap((c) => ['--cap-add', c]),
  '--label', 'boathouse.clone=1',
]
/** A host folder mounted into a box, as one `--mount` option: a path with a colon or comma cannot add options the way `-v host:dest[:opts]` lets it. A comma, quote or line break in a path is refused. */
export function bindMount(host: string, dest: string): string[] {
  for (const p of [host, dest]) if (!p.startsWith('/') || /[,"\r\n\0]/.test(p)) throw new Error(`Cannot mount "${p.slice(0, 80)}" into a box: the path must be absolute and have no comma, quote or line break.`)
  return ['--mount', `type=bind,source=${host},target=${dest}`]
}
/** Is `source`, as the runtime reports a mount, the host folder `host`? Docker Desktop puts a prefix of its own VM before the path (`/host_mnt/Users/...`), which is no folder here. */
const sameFolder = (source: string, host: string): boolean => real(source) === real(host) || ([host, real(host)].some((h) => source.endsWith(h)) && !existsSync(source))
/** box-display's tint2 line, run as `chrome` to bring a hidden dock back. */
export const DOCK_UP = 'export DISPLAY=:1; pgrep -r R,S,D -u chrome -x tint2 >/dev/null || (nohup tint2 -c /etc/xdg/tint2/tint2rc >/home/chrome/log/tint2.log 2>&1 &)'
export const BOX_IDLE_MS = 30 * 60_000
/** How long a busy box is looked at again before it counts as working: longer than a preview's peek takes, shorter than the gap between two of them (and than the 3 s a quit gives stopIdle). */
const SETTLE_MS = 2_000
/** The display image's long-lived screen daemons (box-display, and box-browser's chromium, its children and box-cdp-broker); they never count as work. A viewer or CDP pipe is a `socat`, which does. */
const SCREEN_DAEMON = /^((\S*\/)?(Xvfb|openbox|tint2|x11vnc|chromium|chrome_crashpad_handler)|node \S*box-cdp-broker)(\s|$)/

export const DEFAULT_BOX_IMAGE = 'node:20-bookworm'
/** The plain node image has no `box-provision`, so the Bot runs as its own `node` user (uid 1000), never as root. */
const NODE_USER = '1000:1000'
const NODE_PREP = String.raw`chown node:node /home/box; find /home/box -xdev -mindepth 1 -type d -exec mountpoint -q {} \; -prune -o -exec chown -h node:node {} +`
/** Built locally by `pnpm box:build`; never pulled. */
export const DISPLAY_BOX_IMAGE = 'boathouse-box-display:4'
const LEGACY_DISPLAY_BOX_IMAGE = 'grokbot-box-display:2'

/**
 * The image a new box starts from: an explicit TABS_BOX_IMAGE wins; otherwise the local display image when it was built; otherwise the plain node image.
 * ponytail: setting TABS_BOX_IMAGE to the default name itself reads as unset; add a flag in Config if that ever matters.
 */
export async function resolveImage(configured: string, run: DockerFn): Promise<string> {
  if (configured !== DEFAULT_BOX_IMAGE) return configured
  for (const img of [DISPLAY_BOX_IMAGE, LEGACY_DISPLAY_BOX_IMAGE]) {
    try {
      if ((await run(['image', 'inspect', '-f', '{{.Id}}', img])).code === 0) return img
    } catch { /* try the next tag */ }
  }
  return configured
}

export const MEMORY_GB = [1, 2, 4, 8]
const kb = (out: string): number => (Number(out.trim().split(/\s+/)[0]) || 0) * 1024
const UNITS: Record<string, number> = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3 }
const bytesOf = (s: string): number | undefined => { const m = /^([\d.]+)\s*([a-z]+)$/i.exec(s.trim()); const u = m && UNITS[m[2]!.toLowerCase()]; return m && u ? Math.round(Number(m[1]) * u) : undefined }
/** `docker stats --no-stream --format '{{json .}}'` -> numbers; fields that do not parse stay undefined. */
export function parseStats(out: string): { cpuPct?: number; memBytes?: number; memLimitBytes?: number } {
  try {
    const j = JSON.parse(out.trim().split('\n')[0] ?? '') as { CPUPerc?: string; MemUsage?: string }
    const cpu = parseFloat(j.CPUPerc ?? ''), [used, lim] = (j.MemUsage ?? '').split('/')
    return { cpuPct: Number.isFinite(cpu) ? cpu : undefined, memBytes: bytesOf(used ?? ''), memLimitBytes: bytesOf(lim ?? '') }
  } catch { return {} }
}
/** Bot id for volumes made for a Bot's box (home, browser, and their `-snap` copies); undefined for any other volume. */
export function boxVolumeId(v: string): string | undefined {
  const p = BOX_PREFIXES.find((x) => v.startsWith(x))
  return p ? v.slice(p.length).replace(/-snap$/, '').replace(/-chrome$/, '') || undefined : undefined
}

export function createDockerBox(image: string, o: { /** Stop a box nothing has used for this long (30 min when omitted). */ idleMs?: number; docker?: DockerFn; dockerBin?: DockerBinFn; /** Which CLI runs the box. Docker when omitted. */ backend?: ComputerBackend; /** Host folders to mount read-write into a Bot's box. */ mounts?: (agentId: string) => { host: string; dest: string }[]; /** A new box is about to start from the plain node image because the display image is missing. */ onFallback?: () => void; /** Most boxes running at once; unset means sized from the machine's memory. */ maxRunning?: number; /** Per-Bot limits read when a container is created (memoryGb: 1, 2, 4 or 8; default 2). */ limits?: (agentId: string) => { memoryGb?: number }; /** A path out of the box was refused because it is the browser's private data. */ onBlocked?: (agentId: string, tool: string, path: string) => void; /** The box is about to stop (idle, owner, snapshot); best effort, bounded. */ beforeStop?: (agentId: string) => Promise<void>; /** Tests of the start mechanics only: any call may start the box. Off in the app, where only `start` does (gate.ts). */ lazyStart?: boolean } = {}): Sandbox {
  const backend = o.backend ?? dockerBackend
  const memGb = (id: string): number => { const g = o.limits?.(id).memoryGb; return g !== undefined && MEMORY_GB.includes(g) ? g : 2 }
  const raw: DockerFn = o.docker ?? (backend.kind === 'apple-container' ? containerCli : dockerCli)
  const wrapped: DockerFn = wrapBackend(backend, raw)
  // A frozen daemon must not hang a status read or a stop for ever; long jobs (volume copies, image pulls) pass their own limit.
  const run: DockerFn = (args, ro) => wrapped(args, { killAfterMs: 30_000, ...ro })
  const base = run
  const START_MS = 120_000
  const PULL_MS = 15 * 60_000
  /** One job at a time per Bot across start, snapshot, restore, update and reset: a start must not race a volume copy. */
  const locks = new Map<string, Promise<unknown>>()
  function locked<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
    const p = (locks.get(agentId) ?? Promise.resolve()).catch(() => {}).then(fn)
    locks.set(agentId, p)
    return p.finally(() => { if (locks.get(agentId) === p) locks.delete(agentId) })
  }
  /** Bots whose box runs the plain node image: its display image may have been built since, so each start looks again. */
  const onNode = new Set<string>()
  /** `docker exec` that failed to run (spawn error or no exit status). A command's own non-zero exit is not recorded, nor is a Stop. */
  const recorded = <R extends { stderr: string; code: number | null }>(agentId: string, p: Promise<R>, signal?: AbortSignal): Promise<R> => p.then((r) => {
    if (r.code === null && !signal?.aborted) recordError(new Error(r.stderr.trim() || 'container exec ended without a status'), { source: 'exec', scope: 'box', botId: agentId })
    return r
  }, (e) => {
    recordError(e, { source: 'exec', scope: 'box', botId: agentId })
    throw e
  })
  const execRun = (agentId: string, args: string[], o?: RunOpts): Promise<RunResult> => recorded(agentId, run(args, o), o?.signal)
  const bin: DockerBinFn = o.dockerBin ?? (o.docker ? async (args, { maxBytes, ...ro }) => { // tests that fake only the text runner
    const r = await run(args, ro), stdout = Buffer.from(r.stdout, 'utf8')
    return { stdout, stderr: r.stderr, code: r.code, truncated: stdout.length > maxBytes }
  } : (args, bo) => {
    const spec = backend.prepare(args)
    if (spec.reply) return Promise.resolve({ stdout: Buffer.alloc(0), stderr: spec.reply.stderr, code: spec.reply.code, truncated: false })
    return bytesCli(backend.bin)(spec.args, bo)
  })
  const ensuring = new Map<string, Promise<void>>()
  const mounted = new Set<string>()
  /** Bots whose box is known to have its host folders from the data folder in use. */
  const ours = new Set<string>()
  /** Bots whose running box has no files mount yet: it is replaced as soon as nothing is running in it. */
  const stale = new Set<string>()
  const inflight = new Map<string, number>()
  const lastTouch = new Map<string, number>()
  const idle = new Map<string, NodeJS.Timeout>()
  const idleMs = o.idleMs ?? BOX_IDLE_MS
  let cap = o.maxRunning
  /** Per Bot: do the Bot's commands run as the unprivileged `box` user (display image 2 and later)? Unset until the box was prepared. */
  const iso = new Map<string, boolean>()
  /** `docker exec -u ...` for this Bot: the Bot's own commands as `box`, server-only screen work (`as: 'screen'`) as `chrome`; an older image has neither user. */
  const who = (agentId: string, as?: 'screen' | 'bot'): string[] => (iso.get(agentId) ? ['-u', as === 'screen' ? 'chrome' : 'box'] : [])

  /** Last use per Bot, for evicting the least recent box when too many run, and (re)arms the idle stop. */
  function touch(agentId: string): void {
    lastTouch.set(agentId, Date.now())
    arm(agentId, idleMs)
  }
  function arm(agentId: string, ms: number): void {
    clearTimeout(idle.get(agentId))
    const t = setTimeout(() => void idleStop(agentId), ms)
    t.unref()
    idle.set(agentId, t)
  }
  /** Stop a box only when nothing uses it: no call, untouched for idleMs, nothing but the sleep and the screen daemons inside (a viewer pipe's `socat`, tmux, claude, node all count). */
  /** Let a plugin save what lives only in the box's RAM (the cookie store) before the box stops. Best effort, never blocks a stop for long. */
  const preStop = async (agentId: string): Promise<void> => {
    if (!o.beforeStop) return
    await Promise.race([o.beforeStop(agentId).catch(() => {}), new Promise((r) => setTimeout(r, 20_000).unref())])
  }
  async function idleStop(agentId: string): Promise<void> {
    idle.delete(agentId)
    const left = idleMs - (Date.now() - (lastTouch.get(agentId) ?? 0))
    if (inflight.get(agentId) || left > 0) return arm(agentId, inflight.get(agentId) ? idleMs : left)
    const name = boxName(agentId)
    try {
      if ((await boxState(agentId)) !== 'running') return
      if (await working(name)) return arm(agentId, idleMs)
      if (idle.has(agentId)) return // used while we looked: that use armed the next stop
      await preStop(agentId)
      const r = await run(['stop', name])
      if (r.code !== 0) return log.warn('box', '[box] idle stop failed:', { extra: r.stderr.trim() })
      iso.delete(agentId)
      lastTouch.delete(agentId)
    } catch (e) {
      log.warn('box', '[box] idle stop failed:', { extra: errMsg(e) })
    }
  }
  async function busy<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
    inflight.set(agentId, (inflight.get(agentId) ?? 0) + 1)
    touch(agentId)
    try {
      return await fn()
    } finally {
      inflight.set(agentId, (inflight.get(agentId) ?? 1) - 1)
      touch(agentId)
    }
  }

  /** Does the box have another folder of this computer mounted where one of ours belongs? A container keeps its folders for life, so one made while another data folder was in use still reads and writes that one. Not when it cannot be told. */
  async function elsewhere(agentId: string): Promise<boolean> {
    const want = ours.has(agentId) ? [] : o.mounts?.(agentId) ?? []
    if (!want.length) return false
    let have: { Source?: unknown; Destination?: unknown }[]
    try {
      const m = await run(['inspect', '-f', '{{json .Mounts}}', boxName(agentId)])
      have = m.code === 0 ? JSON.parse(m.stdout) as typeof have : []
    } catch { return false }
    if (!Array.isArray(have) || !have.length) return false
    if (want.some((x) => have.some((h) => h?.Destination === x.dest && typeof h.Source === 'string' && !sameFolder(h.Source, x.host)))) return true
    ours.add(agentId)
    return false
  }

  /** What there is for this Bot now: a box that works in another data folder's files is not on, whatever it still runs. */
  async function state(agentId: string): Promise<BoxState> {
    const s = await boxState(agentId)
    return s === 'running' && (await elsewhere(agentId)) ? 'stopped' : s
  }

  async function boxState(agentId: string): Promise<BoxState> {
    try {
      const r = await run(['inspect', '-f', '{{.State.Running}}', boxName(agentId)], { killAfterMs: 30_000 })
      if (r.code === 0) return r.stdout.trim() === 'true' ? 'running' : 'stopped'
      if (!/no such (object|container)/i.test(r.stderr)) return 'unavailable'
      ours.delete(agentId) // the next one may be made by another server
      return 'absent'
    } catch {
      return 'unavailable'
    }
  }

  /** Is anything but the idle `sleep infinity` and the display image's own screen daemons (see box-display) running in the box? When that cannot be told, yes (do not kill what may be working). */
  async function running(name: string): Promise<boolean> {
    const r = await run(['top', name, '-eo', 'args']).catch(() => undefined)
    if (!r || r.code !== 0) return true
    return r.stdout.split('\n').slice(1).some((l) => l.trim() && l.trim() !== 'sleep infinity' && !SCREEN_DAEMON.test(l.trim()))
  }
  /** `running`, for whoever wants to stop the box: a preview's peek (display.ts) runs in it for a moment every few seconds and must not pass for use, so a busy box is looked at again for a short while. What is really working is still there. */
  async function working(name: string): Promise<boolean> {
    const settle = Math.min(SETTLE_MS, idleMs / 10), until = Date.now() + settle
    while (await running(name)) {
      if (Date.now() >= until) return true
      await new Promise((r) => { setTimeout(r, settle / 5) })
    }
    return false
  }

  /** `docker rename` keeps the home and browser volumes mounted. A failed rename must not start a second, empty computer. */
  async function adopt(agentId: string): Promise<void> {
    const next = boxName(agentId)
    const cur = await run(['inspect', '-f', '{{.State.Running}}', next]).catch(() => undefined)
    if (cur && cur.code === 0) return
    const prev = legacyBoxName(agentId)
    const old = await run(['inspect', '-f', '{{.State.Running}}', prev]).catch(() => undefined)
    if (!old || old.code !== 0) return
    const r = await run(['rename', prev, next])
    if (r.code !== 0) throw new Error(`Could not keep the existing computer (${prev}): ${r.stderr.trim() || r.stdout.trim()}`)
  }

  async function volumeFor(next: string, prev: string): Promise<string> {
    const has = async (v: string) => (await run(['volume', 'inspect', v]).catch(() => undefined))?.code === 0
    if (await has(next)) return next
    if (await has(prev)) return prev
    return next
  }

  async function startImage(): Promise<string> {
    const img = await resolveImage(image, run)
    if (img === DEFAULT_BOX_IMAGE) o.onFallback?.()
    return img
  }

  /** `owner`: the owner asked (gate.ts). Without it nothing is created, pulled, started or replaced; a box already running is used as it is. */
  async function start0(agentId: string, owner: boolean): Promise<void> {
    const run: DockerFn = (args, ro) => base(args, { killAfterMs: START_MS, ...ro }) // a frozen daemon must not hang the turn forever
    await adopt(agentId)
    const name = boxName(agentId)
    let s = await boxState(agentId)
    if (!owner && s !== 'running') throw new ComputerOff()
    if (s === 'unavailable') throw new Error('Docker is not available (is Docker running?). The box cannot start.')
    // Not kept while something runs in it, as below: that is work of the other data, on the other data's files. The home volume stays.
    if (s !== 'absent' && (await elsewhere(agentId))) {
      if (!owner) throw new ComputerOff()
      await run(['rm', '-f', name]); s = 'absent'; forget(agentId)
    }
    const mounts = o.mounts?.(agentId) ?? []
    // A box made from an older display image has no `box`/`chrome` users: it is replaced (volumes kept) once nothing runs in it.
    if (s !== 'absent' && (!mounted.has(agentId) || onNode.has(agentId))) {
      const want = await resolveImage(image, run)
      if (isDisplay(want)) {
        const have = await run(['inspect', '-f', '{{.Config.Image}}', name])
        const got = have.stdout.trim()
        if (have.code === 0) { if (got === DEFAULT_BOX_IMAGE) onNode.add(agentId); else onNode.delete(agentId) }
        // (also a box that fell back to the plain node image before the display image was built: it never gets a screen otherwise)
        // Same tag, rebuilt image: compare image IDs too (a box keeps its old image's scripts forever otherwise).
        let differs = got !== want
        if (!differs && have.code === 0 && got) {
          const [cid, iid] = await Promise.all([run(['inspect', '-f', '{{.Image}}', name]), run(['image', 'inspect', '-f', '{{.Id}}', want])])
          differs = cid.code === 0 && iid.code === 0 && !!cid.stdout.trim() && !!iid.stdout.trim() && cid.stdout.trim() !== iid.stdout.trim()
        }
        if (have.code === 0 && got && differs) {
          if (!owner || (s === 'running' && (await running(name)))) { stale.add(agentId); iso.delete(agentId); return }
          await run(['rm', '-f', name]); s = 'absent'; iso.delete(agentId); onNode.delete(agentId)
        }
      }
    }
    // A box made before files lived in a folder has no mount: replace it (its home volume, and so its data, stays), but never under a
    // running command or background process (anything besides the idle `sleep`): then it waits for a later start, and the output says so.
    if (mounts.length && s !== 'absent' && !mounted.has(agentId)) {
      const m = await run(['inspect', '-f', '{{range .Mounts}}{{.Destination}} {{end}}', name])
      if (m.code === 0 && !mounts.every((x) => m.stdout.split(' ').includes(x.dest))) {
        if (!owner || (s === 'running' && (await running(name)))) { stale.add(agentId); return }
        await run(['rm', '-f', name]); s = 'absent'
      }
    }
    stale.delete(agentId)
    mounted.add(agentId)
    if (s === 'running') return
    iso.delete(agentId)
    // ponytail: counts via `docker ps` on every start (no registry); fine at this scale, cache the list if starts ever get hot.
    // Without an explicit limit the cap is a memory budget in GB that the running boxes' memory limits must fit in; with one, it counts boxes.
    const weighted = o.maxRunning === undefined
    const w = (id: string): number => (weighted ? memGb(id) : 1)
    if (cap === undefined) {
      const mem = Number((await run(['info', '--format', '{{.MemTotal}}']).catch(() => undefined))?.stdout.trim())
      cap = Number.isFinite(mem) && mem > 0 ? Math.min(12, Math.max(2, Math.floor((mem * (backend.kind === 'apple-container' ? 0.4 : 1)) / 1024 ** 3) - 1)) : 6
    }
    const others = new Set<string>()
    for (const label of ['boathouse.clone=1', 'grokbot.clone=1']) {
      for (const n of ((await run(['ps', '--filter', `label=${label}`, '--format', '{{.Names}}']).catch(() => undefined))?.stdout ?? '').split('\n').map((l) => l.trim()))
        if (BOX_PREFIXES.some((p) => n.startsWith(p)) && n !== name) others.add(n)
    }
    const idOf = boxId
    const used = (names: string[]) => names.reduce((n, x) => n + w(idOf(x)), 0)
    if (used([...others]) + w(agentId) > cap) {
      const list = [...others]
      let freed = 0, freedN = 0
      // Looked at together, so several busy boxes cost the second look's wait once.
      const looks = list.filter((n) => !inflight.get(idOf(n))).sort((a, b) => (lastTouch.get(idOf(a)) ?? 0) - (lastTouch.get(idOf(b)) ?? 0)).map((n) => [n, working(n)] as const)
      for (const [n, look] of looks) {
        // In use. The first look is old once the boxes before this one were waited out or stopped (a job may have started since), so an idle box is looked at once more right before its stop.
        if ((await look) || inflight.get(idOf(n)) || (await working(n)) || inflight.get(idOf(n))) continue
        lastTouch.delete(idOf(n)); clearTimeout(idle.get(idOf(n))); idle.delete(idOf(n))
        await preStop(idOf(n))
        await run(['stop', n])
        freed += w(idOf(n)); freedN++
        if (used(list) - freed + w(agentId) <= cap) break
      }
      if (used(list) - freed + w(agentId) > cap) throw new Error(`${list.length - freedN} desktops are running (limit ${weighted ? Math.floor(cap / w(agentId)) : cap}${weighted ? `, ${cap} GB of memory` : ''}). Stop one from its Computer tab.`)
    }
    const img = s === 'stopped' ? undefined : await startImage()
    // `docker run` pulls a missing image inside its 2 minute limit; pull first with a long one, and say so when it fails.
    if (img && (await run(['image', 'inspect', '-f', '{{.Id}}', img]).catch(() => undefined))?.code !== 0) {
      const pr = await base(['pull', img], { killAfterMs: PULL_MS })
      if (pr.code !== 0) throw new Error(pr.code === null ? `Downloading the computer image (${img}) took longer than 15 minutes. Check the connection and try again.` : `Could not download the computer image (${img}): ${(pr.stderr || pr.stdout).trim().slice(-300)}`)
    }
    const homeVol = s === 'absent' ? await volumeFor(name, legacyBoxName(agentId)) : name
    const chromeVol = s === 'absent' ? await volumeFor(chromeVolume(agentId), `${legacyBoxName(agentId)}-chrome`) : chromeVolume(agentId)
    const r =
      s === 'stopped'
        ? await run(['start', name])
        : await run(['run', '-d', '--name', name, '-v', `${homeVol}:/home/box`, ...(img !== DEFAULT_BOX_IMAGE ? ['-v', `${chromeVol}:/home/chrome`] : []), ...mounts.flatMap((x) => bindMount(x.host, x.dest)), '-w', '/home/box', '--memory', `${memGb(agentId)}g`, '--cpus', '2', '--shm-size', '512m', '--init', ...(img === DEFAULT_BOX_IMAGE ? ['--user', NODE_USER] : []), ...HARDENING_FLAGS, img!, 'sleep', 'infinity'])
    if (r.code !== 0) throw new Error(`Could not start the box: ${r.stderr.trim() || r.stdout.trim()}`)
    if (img === DEFAULT_BOX_IMAGE) onNode.add(agentId)
    if (s === 'absent') ours.add(agentId)
  }

  /**
   * The cookie store lives in RAM: Chromium writes Default/Cookies{,-journal,-wal,-shm} directly (checked on Chromium 156), so each is a symlink into
   * /dev/shm/chrome-net (wiped when the container stops); Default/Network is linked too in case a later Chromium moves the store there. A real file or dir
   * (today's plaintext store) is deleted before a browser can start. Idempotent; a failure exits non-zero and fails the whole provision (closed).
   */
  const RAMSTORE = String.raw`P=/home/chrome/.chrome-profile/Default; R=/dev/shm/chrome-net; install -d -o chrome -g chrome -m 700 /home/chrome/.chrome-profile "$P" "$R" && for f in Cookies Cookies-journal Cookies-wal Cookies-shm Network; do t="$R/$f"; [ "$f" = Network ] && t="$R"; [ "$(readlink "$P/$f")" = "$t" ] || { rm -rf "$P/$f" && ln -sfn "$t" "$P/$f" && chown -h chrome:chrome "$P/$f"; } || exit 1; done`
  /**
   * The Bot drives the box browser's GUI, so keep it from opening the cookie DB or the profile as a page (file://, view-source:, DevTools). A root-owned
   * managed policy (Debian's path) that the chrome user cannot edit; rewritten on every start, a failure fails the provision. CDP over the pipe is unaffected.
   * No file dialogs either, to open or to save: the Bot is told to attach files with boathouse_browser's upload (library files only, with its own card). The setting covers dialogs and
   * nothing else. A page's own downloads and DOM.setFileInputFiles need no dialog, and a Chromium that is already running rereads the policy by itself (both checked on Chrome 159).
   */
  const POLICY_FILE = '/etc/chromium/policies/managed/boathouse.json'
  const POLICY = JSON.stringify({ URLBlocklist: ['file://*', 'devtools://*', 'chrome://settings/*', 'chrome://password-manager/*'], AllowFileSelectionDialogs: false }) // not DeveloperToolsAvailability: it blocks our own CDP (Target.attachToTarget)
  const POLICY_CMD = `install -d -m 755 -o root -g root /etc/chromium/policies/managed && printf '%s' '${POLICY}' > ${POLICY_FILE}.tmp && chown root:root ${POLICY_FILE}.tmp && chmod 644 ${POLICY_FILE}.tmp && mv -f ${POLICY_FILE}.tmp ${POLICY_FILE}`
  /** Chown /home/box ourselves (mount points pruned) before box-provision: images in the wild chown host-folder mounts, which Apple containers refuse. */
  const PROVISION = String.raw`command -v box-provision >/dev/null || exit 3; [ -e /root/.box-owned ] || { find /home/box -xdev -mindepth 1 -type d -exec mountpoint -q {} \; -prune -o -exec chown -h box:box {} + ; touch /root/.box-owned; }; box-provision && ${RAMSTORE} && ${POLICY_CMD} && echo isolated`

  /** Hand the volumes to the right users (as root, once per container start). Only an image with `box-provision` is isolated; failing to prepare one fails closed. */
  async function start(agentId: string, owner: boolean): Promise<void> {
    await locked(agentId, () => start0(agentId, owner))
    if (iso.has(agentId)) return
    const r = await execRun(agentId, ['exec', '-u', 'root', boxName(agentId), 'sh', '-c', PROVISION], { killAfterMs: START_MS })
    // Exit 3: the image has no `box-provision`, so there is no `box` user and no isolation. Only the plain node image (the owner is told, and it has no browser volume) may run that way; any other image is refused, never run as root.
    if (r.code === 3 && !onNode.has(agentId)) throw new Error('This computer\'s image has no isolation step (box-provision), so it was not started. Update the Bot computer image in Settings and start it again.')
    if (r.code === 3) await execRun(agentId, ['exec', '-u', 'root', boxName(agentId), 'sh', '-c', NODE_PREP], { killAfterMs: START_MS }) // the home volume was made by root: hand it to the user the fallback runs as
    if (r.code !== 0 && r.code !== 3) throw new Error(`Could not prepare the computer: ${(r.stderr || r.stdout).trim().slice(-300)}`)
    iso.set(agentId, r.code === 0 && r.stdout.trim() === 'isolated')
  }

  /** Ready a running box for use (never starts a stopped one); concurrent callers share one attempt. */
  function ensure(agentId: string, signal?: AbortSignal): Promise<void> {
    let p = ensuring.get(agentId)
    if (!p) {
      p = start(agentId, !!o.lazyStart).finally(() => ensuring.delete(agentId))
      ensuring.set(agentId, p)
    }
    return signal ? raceAbort(p, signal) : p
  }

  const exec = (agentId: string, command: string, o: ExecOpts = {}): Promise<ExecResult> => busy(agentId, () => exec1(agentId, command, o))

  async function exec1(agentId: string, command: string, o: ExecOpts): Promise<ExecResult> {
    await ensure(agentId, o.signal)
    const sec = Math.max(1, Math.min(o.timeoutSec ?? 120, 3600))
    const job = o.signal && foregroundLaunch(randomUUID(), command, sec) // only a command that can be stopped needs its pid
    let open = true, known!: (pid?: number) => void
    const pid = new Promise<number | undefined>((r) => { known = r })
    const closed = () => { open = false; known() }
    // On Stop the caller has its answer at once; the command is ended after that. Its pid can still be on the way, when Stop came while the box was starting it.
    const end = () => void busy(agentId, async () => {
      const n = await pid
      if (!n || !open) return // it never ran, or it finished in the same moment
      await stopInBox({ state, exec }, agentId, n, job!.log, o.as).catch((e: unknown) => {
        if (!open) return
        log.warn('box', '[box] could not stop a command:', { extra: errMsg(e) })
        o.onStopFailed?.({ pid: n, logPath: job!.log })
      })
    }).catch((e: unknown) => log.warn('box', '[box] stop:', { extra: errMsg(e) }))
    o.signal?.addEventListener('abort', end, { once: true })
    // `timeout` inside the container kills the command itself; the host-side kill is only a backstop.
    const r = await execRun(agentId, ['exec', ...(o.input !== undefined ? ['-i'] : []), ...who(agentId, o.as), boxName(agentId), ...(job?.argv ?? ['timeout', '-k', '5', String(sec), 'bash', '-lc', command])], {
      input: o.input,
      signal: o.signal,
      killAfterMs: (sec + 15) * 1000,
      onChunk: o.onChunk,
      maxOutput: o.maxOutput,
      ...(job ? { own: { line: (l) => { const n = job.pid(l); if (n) known(n); return !!n }, closed } } : {}),
    }).catch((e: unknown) => { closed(); throw e }).finally(() => o.signal?.removeEventListener('abort', end))
    const notice = stale.has(agentId) ? `\n[notice: this computer will be rebuilt (a newer image or a ~/files folder) the next time nothing is running in it; your files in ${BOX_HOME} are kept]` : ''
    const cut = r.cut ? { cut: true } : {}
    if (r.code === 124 || r.code === 137) return { output: `${r.combined}\n[timed out after ${sec}s]${notice}`, exitCode: r.code, ...cut }
    return { output: r.combined + notice, exitCode: r.code, ...cut }
  }

  /** One program, one argv: every element reaches the program as is (no shell). Server code only; there is no root. */
  const execArgv = (agentId: string, argv: string[], o: ExecArgvOpts = {}): Promise<ExecResult> => busy(agentId, () => execArgv1(agentId, argv, o))

  async function execArgv1(agentId: string, argv: string[], o: ExecArgvOpts): Promise<ExecResult> {
    if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== 'string' || a.includes('\0'))) throw new Error('execArgv needs a non-empty list of strings without NUL')
    if (!argv[0]) throw new Error('execArgv needs a program name first')
    await ensure(agentId, o.signal)
    const sec = Math.max(1, Math.min(Math.trunc(o.timeoutSec ?? 120) || 1, 600))
    const r = await execRun(agentId, ['exec', ...(o.detach ? ['-d'] : []), ...(o.input !== undefined ? ['-i'] : []), ...who(agentId, o.as === 'screen' ? 'screen' : 'bot'), boxName(agentId), 'env', 'DISPLAY=:1', 'timeout', '-k', '5', String(sec), ...argv], {
      input: o.input,
      signal: o.signal,
      killAfterMs: (sec + 15) * 1000,
      maxOutput: o.maxOutput,
    })
    if (o.detach) {
      if (r.code !== 0) throw new Error(`Could not start it in the background: ${(r.stderr || r.stdout).trim().slice(-300) || `exit code ${r.code}`}`)
      return { output: '', exitCode: 0 }
    }
    if (r.code === 124 || r.code === 137) return { output: `${r.combined}\n[timed out after ${sec}s]`, exitCode: r.code }
    return { output: r.combined, exitCode: r.code }
  }

  const FILE_OP_SEC = 60
  /** One file operation as the Bot's user: bounded inside and outside the box, ended by `signal`; a non-zero exit throws the program's own words. */
  const fileOp = <R extends { stderr: string; code: number | null }>(agentId: string, args: string[], signal: AbortSignal | undefined, go: (argv: string[], o: { signal?: AbortSignal; killAfterMs: number }) => Promise<R>): Promise<R> =>
    busy(agentId, async () => {
      await ensure(agentId, signal)
      const r = await recorded(agentId, go(['exec', '-i', ...who(agentId), boxName(agentId), 'timeout', '-k', '5', String(FILE_OP_SEC), ...args], { signal, killAfterMs: (FILE_OP_SEC + 15) * 1000 }), signal)
      if (r.code !== 0) throw new Error(r.stderr.trim() || `exit code ${r.code}`)
      return r
    })
  /** Its stdout is for reading by eye only: past 100,000 characters the middle is cut. File contents go through `bin`. */
  const mustRun = async (agentId: string, args: string[], input?: string, signal?: AbortSignal): Promise<string> => (await fileOp(agentId, args, signal, (argv, o) => run(argv, { input, ...o }))).stdout

  async function spawnProc(agentId: string, argv: string[], so: BoxSpawnOpts): Promise<SandboxProc> {
    await ensure(agentId)
    inflight.set(agentId, (inflight.get(agentId) ?? 0) + 1)
    touch(agentId)
    const spec = backend.prepare(['exec', '-i', ...who(agentId), boxName(agentId), ...argv])
    const child = spawnCli(backend.bin, spec.args ?? [], { stdio: ['pipe', 'pipe', 'pipe'] })
    child.stdout.setEncoding('utf8').on('data', so.onStdout)
    child.stderr.setEncoding('utf8').on('data', (s: string) => so.onStderr?.(s))
    child.stdin.on('error', () => {})
    const exited = new Promise<number | null>((resolve) => {
      const done = (code: number | null) => {
        inflight.set(agentId, Math.max(0, (inflight.get(agentId) ?? 1) - 1))
        touch(agentId)
        resolve(code)
      }
      child.on('error', () => done(null))
      child.on('close', done)
    })
    return { write: (s) => void child.stdin.write(s), end: () => void child.stdin.end(), kill: () => void child.kill('SIGKILL'), exited }
  }

  const has = async (v: string) => (await run(['volume', 'inspect', v]).catch(() => undefined))?.code === 0
  /** [live volume, snapshot volume] for the home and browser volumes (legacy names when those are what exist). */
  async function volumes(agentId: string): Promise<[string, string][]> {
    const home = await volumeFor(boxName(agentId), `${legacyBoxName(agentId)}`), chrome = await volumeFor(chromeVolume(agentId), `${legacyBoxName(agentId)}-chrome`)
    return [[home, `${boxName(agentId)}-snap`], [chrome, `${chromeVolume(agentId)}-snap`]]
  }
  /** Replace the contents of `to` with `from` using a throwaway container as root (the box must not be using them). */
  async function copyVol(from: string, to: string, strip = ''): Promise<void> {
    await run(['volume', 'create', to])
    const r = await run(['run', '--rm', '-u', 'root', '-v', `${from}:/from`, '-v', `${to}:/to`, await resolveImage(image, run), 'sh', '-c', `find /to -mindepth 1 -delete; cp -a /from/. /to/${strip}`], { killAfterMs: 30 * 60_000 })
    if (r.code !== 0) throw new Error(`Could not copy the computer's files: ${(r.stderr || r.stdout).trim().slice(-300)}`)
  }
  /** A snapshot carries no logins: the sealed copy, and any cookie store (on disk or the dangling link to the RAM one). Restoring one leaves the grants "missing". */
  const NO_COOKIES = '; rm -rf /to/.boathouse /to/.chrome-profile/Default/Network /to/.chrome-profile/Default/Cookies*'
  /** The browser's private data is never read out, even though the Bot's user could not read it anyway: refuse, and tell the owner's audit trail. */
  const deny = (agentId: string, tool: string, p: string): string => {
    if (isPrivateBoxPath(p)) { o.onBlocked?.(agentId, tool, p); throw new PrivatePathError(`"${p}" is the browser's private data`) }
    return p
  }
  const forget = (agentId: string) => { mounted.delete(agentId); stale.delete(agentId); iso.delete(agentId); onNode.delete(agentId); ours.delete(agentId) }
  /** Stop the box, then copy its home and browser volumes into `<volume>-snap` volumes. */
  const snapshot = (agentId: string): Promise<void> => locked(agentId, () => snapshot0(agentId))
  async function snapshot0(agentId: string): Promise<void> {
    const s = await boxState(agentId)
    if (s === 'unavailable') throw new Error('Docker is not available')
    if (s === 'absent') throw new Error('This computer has not been started yet, so there is nothing to snapshot')
    clearTimeout(idle.get(agentId)); idle.delete(agentId)
    if (s === 'running') { await preStop(agentId); const r = await run(['stop', boxName(agentId)]); if (r.code !== 0) throw new Error(`Could not stop the box: ${r.stderr.trim()}`); iso.delete(agentId); lastTouch.delete(agentId) }
    for (const [vol, snap] of await volumes(agentId)) await copyVol(vol, snap, snap.endsWith('-chrome-snap') ? NO_COOKIES : '')
  }

  return {
    state,
    start: (agentId) => busy(agentId, () => start(agentId, true)),
    isolated: async (agentId) => (await ensure(agentId), iso.get(agentId) === true),
    label: boxName,
    exec,
    execArgv,
    spawn: spawnProc,
    readFile: async (a, p, ro) => {
      const { stdout, truncated } = await fileOp(a, ['head', '-c', String(READ_MAX + 1), '--', normBox(deny(a, 'readFile', p))], ro?.signal, (argv, bo) => bin(argv, { maxBytes: READ_MAX + 1, ...bo }))
      if (truncated) throw new Error(`Could not read ${p} whole`)
      return stdout.length > READ_MAX ? `${stdout.subarray(0, READ_MAX).toString('utf8')}\n[truncated: only the first ${READ_MAX / 1_048_576} MB of this file is shown]` : stdout.toString('utf8')
    },
    // tmp + mv: a kill mid-write leaves the previous file intact (the trap removes the partial tmp). A killed docker client only ends the input, so the size is checked before the move.
    writeFile: async (a, p, c, ro) => {
      await mustRun(a, ['sh', '-c', `t="$1.tmp.$$"; trap 'rm -f "$t"' EXIT; trap 'exit 143' INT TERM; mkdir -p "$(dirname "$1")" && cat > "$t" && { [ $(wc -c < "$t") -eq ${Buffer.byteLength(c, 'utf8')} ] || { echo 'the text did not arrive whole, so the file was not changed' >&2; exit 74; }; } && mv -f "$t" "$1"`, 'sh', normBox(deny(a, 'writeFile', p))], c, ro?.signal)
    },
    list: async (a, p, ro) => mustRun(a, ['ls', '-la', '--', normBox(deny(a, 'list', p))], undefined, ro?.signal),
    copyOut: (agentId, p, co = {}) =>
      busy(agentId, async () => {
        let abs: string
        try { abs = boxPath(p) } catch (e) { if (e instanceof PrivatePathError) o.onBlocked?.(agentId, 'copyOut', p); throw e }
        const max = co.maxBytes ?? COPY_FILE_MAX
        await ensure(agentId)
        const probe = await execRun(agentId, ['exec', ...who(agentId), boxName(agentId), 'sh', '-c', PROBE, 'sh', abs])
        if (probe.code !== 0) throw new Error(probe.stderr.trim() || `Could not look at ${p}`)
        const [kind, size] = probe.stdout.trim().split(' ')
        if (kind === 'missing') throw new Error(`${p} does not exist in the box`)
        if (kind === 'link') throw new Error(`${p} is a symlink or sits behind one; symlinks are not copied out`)
        if (kind !== 'file') throw new Error(`${p} is not a regular file`)
        if (Number(size) > max) throw new Error(`${p} is too large (${Math.ceil(Number(size) / 1_048_576)} MB; max ${Math.floor(max / 1_048_576)} MB per file)`)
        // tar adds headers and padding (a few KB); the cap keeps a file that grows from filling memory.
        const r = await bin(['exec', ...who(agentId), boxName(agentId), 'sh', '-c', TAR, 'sh', abs], { maxBytes: max + 65_536, signal: co.signal })
        if (r.truncated) throw new Error(`${p} grew past ${Math.floor(max / 1_048_576)} MB while copying`)
        if (r.code !== 0) throw new Error(r.stderr.trim() || `Could not copy ${p}`)
        try { return untar1(r.stdout, max) } catch (e) { throw new Error(`${p}: ${(e as Error).message}`) }
      }),
    /** App quit: stop every box that is running nothing but its screen daemons. Busy ones are left to finish. */
    async stopIdle() {
      const names = new Set<string>()
      for (const label of ['boathouse.clone=1', 'grokbot.clone=1'])
        for (const n of ((await run(['ps', '--filter', `label=${label}`, '--format', '{{.Names}}']).catch(() => undefined))?.stdout ?? '').split('\n').map((l) => l.trim()))
          if (BOX_PREFIXES.some((p) => n.startsWith(p))) names.add(n)
      // All at once: a quit waits 3 s, and the time a busy box is looked at again must not use up an idle one's turn.
      await Promise.all([...names].map(async (n) => { if (!(await working(n))) { await preStop(boxId(n)); await run(['stop', n]).catch(() => {}) } }))
    },
    async adoptRunning() {
      for (const label of ['boathouse.clone=1', 'grokbot.clone=1'])
        for (const n of ((await run(['ps', '--filter', `label=${label}`, '--format', '{{.Names}}']).catch(() => undefined))?.stdout ?? '').split('\n').map((l) => l.trim()))
          if (BOX_PREFIXES.some((p) => n.startsWith(p))) touch(boxId(n))
    },
    async stop(agentId) {
      clearTimeout(idle.get(agentId))
      idle.delete(agentId)
      if ((await boxState(agentId)) === 'running') await preStop(agentId)
      const r = await run(['stop', boxName(agentId)])
      if (r.code !== 0 && !/no such (object|container)/i.test(r.stderr)) throw new Error(`Could not stop the box: ${r.stderr.trim()}`)
      iso.delete(agentId)
      lastTouch.delete(agentId)
    },
    update: (agentId) => locked(agentId, async () => {
      await snapshot0(agentId)
      await run(['rm', '-f', boxName(agentId), legacyBoxName(agentId)])
      forget(agentId)
    }),
    snapshot,
    restore: (agentId) => locked(agentId, async () => {
      const pairs = await volumes(agentId)
      for (const [, snap] of pairs) if (!(await has(snap))) throw new Error('No snapshot yet for this computer')
      await run(['rm', '-f', boxName(agentId), legacyBoxName(agentId)])
      forget(agentId)
      for (const [vol, snap] of pairs) await copyVol(snap, vol)
    }),
    async stats(agentId) {
      if ((await state(agentId)) !== 'running') return undefined
      const name = boxName(agentId)
      const st = backend.kind === 'docker' ? await run(['stats', '--no-stream', '--format', '{{json .}}', name]).catch(() => undefined) : undefined
      const du = await run(['exec', '-u', 'root', name, 'du', '-sk', BOX_HOME]).catch(() => undefined)
      return { ...(st?.code === 0 ? parseStats(st.stdout) : {}), ...(du?.code === 0 ? { diskBytes: kb(du.stdout) } : {}) }
    },
    async cleanup(agentId) {
      if ((await state(agentId)) !== 'running') throw new Error('Start this computer first (clean up runs inside it)')
      const name = boxName(agentId), sh = (cmd: string) => run(['exec', ...who(agentId), name, 'sh', '-c', cmd])
      const used = async () => kb((await sh('du -sk /home/box /tmp 2>/dev/null | awk \'{s+=$1}END{print s}\'')).stdout)
      const before = await used()
      await sh('rm -rf /home/box/.cache/* /home/box/.cache/.[!.]* /tmp/* 2>/dev/null; true')
      return { freedBytes: Math.max(0, before - (await used())) }
    },
    async dock(agentId, show) {
      if ((await state(agentId)) !== 'running') return
      const name = boxName(agentId)
      if (!show) return void (await run(['exec', '-u', 'root', name, 'pkill', '-u', 'chrome', '-x', 'tint2']))
      // Same line box-display uses; as chrome, on the screen's DISPLAY.
      await run(['exec', '-u', 'chrome', name, 'sh', '-c', DOCK_UP])
    },
    async removeOrphans(keep, o2) {
      const r = await run(['volume', 'ls', '-q'])
      const removed: string[] = []
      for (const v of r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) {
        const id = boxVolumeId(v)
        if (id === undefined || keep.has(id) || (o2?.snapOnly && !v.endsWith('-snap'))) continue
        if ((await run(['volume', 'rm', v])).code === 0) removed.push(v)
      }
      return removed
    },
    reset: (agentId) => locked(agentId, async () => {
      const name = boxName(agentId)
      const prev = legacyBoxName(agentId)
      clearTimeout(idle.get(agentId))
      idle.delete(agentId)
      await run(['rm', '-f', name, prev]).catch((e) => log.warn('box', '[box] rm failed:', { extra: errMsg(e) }))
      forget(agentId)
      // The snapshot volumes go too: a reset that left them would keep the Bot's old files (and logins) on disk.
      for (const v of [name, prev, chromeVolume(agentId), `${prev}-chrome`, `${name}-snap`, `${chromeVolume(agentId)}-snap`, `${prev}-snap`, `${prev}-chrome-snap`]) await run(['volume', 'rm', '-f', v]).catch(() => {})
    }),
  }
}
