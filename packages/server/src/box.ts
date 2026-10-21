import { spawn } from 'node:child_process'
import path from 'node:path'
import type { BoxState } from '@grokbot/protocol'
import { Capture, errMsg } from './util.js'

export interface BoxExecOpts {
  timeoutSec?: number
  signal?: AbortSignal
  /** Called with each output chunk (for live outputTail). */
  onChunk?: (s: string) => void
}
export interface BoxExecResult {
  output: string
  exitCode: number | null
}
/** A long-running process in the box with a live stdin/stdout (the sandbox slot's streaming exec). */
export interface BoxProc {
  write(s: string): void
  end(): void
  kill(): void
  /** Resolves with the exit code once the process and its output are done. */
  exited: Promise<number | null>
}
export interface BoxSpawnOpts {
  onStdout(s: string): void
  onStderr?(s: string): void
}
/** A Bot's Docker container ("the Bot's computer"). Injectable for tests. */
export interface Box {
  state(agentId: string): Promise<BoxState>
  exec(agentId: string, command: string, o?: BoxExecOpts): Promise<BoxExecResult>
  readFile(agentId: string, path: string): Promise<string>
  writeFile(agentId: string, path: string, content: string): Promise<void>
  list(agentId: string, path: string): Promise<string>
  /** Binary-safe copy of one regular file out of the box. Paths: the box home or /tmp only; symlinks and files over `maxBytes` (default 100 MB) are refused. */
  copyOut(agentId: string, path: string, o?: { maxBytes?: number; signal?: AbortSignal }): Promise<Buffer>
  reset(agentId: string): Promise<void>
  /** Streaming exec: argv runs directly (no shell) with stdin kept open. Optional so simple fakes need not implement it. */
  spawn?(agentId: string, argv: string[], o: BoxSpawnOpts): Promise<BoxProc>
}

export const BOX_HOME = '/home/box'
export const COPY_FILE_MAX = 100 * 1_048_576, COPY_CALL_MAX = 500 * 1_048_576

/** Absolute, normalized path inside the box home or /tmp; `~/x` and relative paths mean the home. Throws an owner-readable Error otherwise. */
export function boxPath(p: string): string {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) throw new Error('Give a file path')
  const raw = p.trim()
  const abs = path.posix.normalize(raw === '~' || raw.startsWith('~/') ? BOX_HOME + raw.slice(1) : raw.startsWith('/') ? raw : `${BOX_HOME}/${raw}`)
  const within = (root: string) => abs === root || abs.startsWith(`${root}/`)
  if (!within(BOX_HOME) && !within('/tmp')) throw new Error(`"${p}" is outside the box home (${BOX_HOME}) and /tmp, so it cannot be copied out`)
  return abs.length > 1 && abs.endsWith('/') ? abs.slice(0, -1) : abs
}

export const boxName = (agentId: string): string => `grokbot-box-${agentId}`

export interface RunOpts {
  input?: string
  signal?: AbortSignal
  killAfterMs?: number
  onChunk?: (s: string) => void
}
export interface RunResult {
  stdout: string
  stderr: string
  /** stdout+stderr interleaved in arrival order, capped. */
  combined: string
  code: number | null
}

export type DockerFn = (args: string[], o?: RunOpts) => Promise<RunResult>
/** Like DockerFn but stdout stays raw bytes; stops (and reports `truncated`) once more than `maxBytes` arrive. */
export type DockerBinFn = (args: string[], o: { maxBytes: number; signal?: AbortSignal }) => Promise<{ stdout: Buffer; stderr: string; code: number | null; truncated: boolean }>

const dockerBin: DockerBinFn = (args, o) =>
  new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let n = 0, truncated = false, stderr = ''
    child.stdout.on('data', (b: Buffer) => {
      n += b.length
      if (n > o.maxBytes) { truncated = true; child.kill('SIGKILL'); return }
      chunks.push(b)
    })
    child.stderr.on('data', (b: Buffer) => { if (stderr.length < 4000) stderr += b.toString('utf8') })
    o.signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
    child.on('error', reject)
    child.on('close', (code) => resolve({ stdout: truncated ? Buffer.alloc(0) : Buffer.concat(chunks), stderr, code, truncated }))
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

function docker(args: string[], o: RunOpts = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const out = new Capture(), err = new Capture(), both = new Capture()
    const feed = (cap: Capture) => (b: Buffer) => {
      const s = b.toString('utf8')
      cap.push(s)
      both.push(s)
      o.onChunk?.(both.recent())
    }
    child.stdout.on('data', feed(out))
    child.stderr.on('data', feed(err))
    const kill = () => child.kill('SIGKILL')
    const timer = o.killAfterMs ? setTimeout(kill, o.killAfterMs) : undefined
    o.signal?.addEventListener('abort', kill, { once: true })
    child.on('error', (e) =>
      reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error('Docker is not installed (docker not found on PATH)') : e),
    )
    child.on('close', (code) => {
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', kill)
      resolve({ stdout: out.toString(), stderr: err.toString(), combined: both.toString(), code })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(o.input ?? '')
  })
}

/** H9: container hardening flags. The only host mounts are the folders plugins ask for (`boxMounts`: the Bot's files folder), and no env passthrough (no -e). */
export const HARDENING_FLAGS = [
  '--security-opt', 'no-new-privileges', '--pids-limit', '512', '--cap-drop', 'NET_RAW', '--cap-drop', 'SYS_ADMIN', '--label', 'grokbot.clone=1',
]
export const BOX_IDLE_MS = 15 * 60_000

export function createDockerBox(image: string, o: { idleMs?: number; docker?: DockerFn; dockerBin?: DockerBinFn; /** Host folders to mount read-write into a Bot's box. */ mounts?: (agentId: string) => { host: string; dest: string }[] } = {}): Box {
  const run: DockerFn = o.docker ?? docker
  const bin: DockerBinFn = o.dockerBin ?? dockerBin
  const idleMs = o.idleMs ?? BOX_IDLE_MS
  const ensuring = new Map<string, Promise<void>>()
  const mounted = new Set<string>()
  /** Bots whose running box has no files mount yet: it is replaced as soon as nothing is running in it. */
  const stale = new Set<string>()
  const idle = new Map<string, NodeJS.Timeout>()
  const inflight = new Map<string, number>()

  /** H9: (re)arm the idle stop. A box with a running tool call is never stopped. */
  function touch(agentId: string): void {
    clearTimeout(idle.get(agentId))
    const t = setTimeout(() => {
      if (inflight.get(agentId)) return touch(agentId)
      idle.delete(agentId)
      void run(['stop', boxName(agentId)]).catch(() => {})
    }, idleMs)
    t.unref()
    idle.set(agentId, t)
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

  async function state(agentId: string): Promise<BoxState> {
    try {
      const r = await run(['inspect', '-f', '{{.State.Running}}', boxName(agentId)])
      if (r.code === 0) return r.stdout.trim() === 'true' ? 'running' : 'stopped'
      return /no such (object|container)/i.test(r.stderr) ? 'absent' : 'unavailable'
    } catch {
      return 'unavailable'
    }
  }

  /** Is anything but the idle `sleep infinity` running in the box? When that cannot be told, yes (do not kill what may be working). */
  async function running(name: string): Promise<boolean> {
    const r = await run(['top', name, '-eo', 'args']).catch(() => undefined)
    if (!r || r.code !== 0) return true
    return r.stdout.split('\n').slice(1).some((l) => l.trim() && l.trim() !== 'sleep infinity')
  }

  async function start(agentId: string): Promise<void> {
    const name = boxName(agentId)
    let s = await state(agentId)
    if (s === 'unavailable') throw new Error('Docker is not available (is Docker running?). The box cannot start.')
    const mounts = o.mounts?.(agentId) ?? []
    // A box made before files lived in a folder has no mount: replace it (its home volume, and so its data, stays), but never under a
    // running command or background process (anything besides the idle `sleep`): then it waits for a later start, and the output says so.
    if (mounts.length && s !== 'absent' && !mounted.has(agentId)) {
      const m = await run(['inspect', '-f', '{{range .Mounts}}{{.Destination}} {{end}}', name])
      if (m.code === 0 && !mounts.every((x) => m.stdout.split(' ').includes(x.dest))) {
        if (s === 'running' && (await running(name))) { stale.add(agentId); return }
        await run(['rm', '-f', name]); s = 'absent'
      }
    }
    stale.delete(agentId)
    mounted.add(agentId)
    if (s === 'running') return
    const r =
      s === 'stopped'
        ? await run(['start', name])
        : await run(['run', '-d', '--name', name, '-v', `${name}:/home/box`, ...mounts.flatMap((x) => ['-v', `${x.host}:${x.dest}`]), '-w', '/home/box', '--memory', '2g', '--cpus', '2', ...HARDENING_FLAGS, image, 'sleep', 'infinity'])
    if (r.code !== 0) throw new Error(`Could not start the box: ${r.stderr.trim() || r.stdout.trim()}`)
  }

  /** Lazy start; concurrent callers share one attempt. */
  function ensure(agentId: string): Promise<void> {
    let p = ensuring.get(agentId)
    if (!p) {
      p = start(agentId).finally(() => ensuring.delete(agentId))
      ensuring.set(agentId, p)
    }
    return p
  }

  const exec = (agentId: string, command: string, o: BoxExecOpts = {}): Promise<BoxExecResult> => busy(agentId, () => exec1(agentId, command, o))

  async function exec1(agentId: string, command: string, o: BoxExecOpts): Promise<BoxExecResult> {
    await ensure(agentId)
    const sec = Math.max(1, Math.min(o.timeoutSec ?? 120, 3600))
    // `timeout` inside the container kills the command itself; the host-side kill is only a backstop.
    const r = await run(['exec', boxName(agentId), 'timeout', '-k', '5', String(sec), 'bash', '-lc', command], {
      signal: o.signal,
      killAfterMs: (sec + 15) * 1000,
      onChunk: o.onChunk,
    })
    const notice = stale.has(agentId) ? `\n[notice: this computer will be rebuilt with a ~/files folder the next time nothing is running in it; your files in ${BOX_HOME} are kept]` : ''
    if (r.code === 124 || r.code === 137) return { output: `${r.combined}\n[timed out after ${sec}s]${notice}`, exitCode: r.code }
    return { output: r.combined + notice, exitCode: r.code }
  }

  const mustRun = (agentId: string, args: string[], input?: string): Promise<string> =>
    busy(agentId, async () => {
      await ensure(agentId)
      const r = await run(['exec', '-i', boxName(agentId), ...args], { input })
      if (r.code !== 0) throw new Error(r.stderr.trim() || `exit code ${r.code}`)
      return r.stdout
    })

  async function spawnProc(agentId: string, argv: string[], so: BoxSpawnOpts): Promise<BoxProc> {
    await ensure(agentId)
    inflight.set(agentId, (inflight.get(agentId) ?? 0) + 1)
    touch(agentId)
    const child = spawn('docker', ['exec', '-i', boxName(agentId), ...argv], { stdio: ['pipe', 'pipe', 'pipe'] })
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

  return {
    state,
    exec,
    spawn: spawnProc,
    readFile: (a, p) => mustRun(a, ['cat', '--', p]),
    writeFile: async (a, p, c) => {
      await mustRun(a, ['sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', p], c)
    },
    list: (a, p) => mustRun(a, ['ls', '-la', '--', p]),
    copyOut: (agentId, p, co = {}) =>
      busy(agentId, async () => {
        const abs = boxPath(p)
        const max = co.maxBytes ?? COPY_FILE_MAX
        await ensure(agentId)
        const probe = await run(['exec', boxName(agentId), 'sh', '-c', PROBE, 'sh', abs])
        if (probe.code !== 0) throw new Error(probe.stderr.trim() || `Could not look at ${p}`)
        const [kind, size] = probe.stdout.trim().split(' ')
        if (kind === 'missing') throw new Error(`${p} does not exist in the box`)
        if (kind === 'link') throw new Error(`${p} is a symlink or sits behind one; symlinks are not copied out`)
        if (kind !== 'file') throw new Error(`${p} is not a regular file`)
        if (Number(size) > max) throw new Error(`${p} is too large (${Math.ceil(Number(size) / 1_048_576)} MB; max ${Math.floor(max / 1_048_576)} MB per file)`)
        // tar adds headers and padding (a few KB); the cap keeps a file that grows from filling memory.
        const r = await bin(['exec', boxName(agentId), 'sh', '-c', TAR, 'sh', abs], { maxBytes: max + 65_536, signal: co.signal })
        if (r.truncated) throw new Error(`${p} grew past ${Math.floor(max / 1_048_576)} MB while copying`)
        if (r.code !== 0) throw new Error(r.stderr.trim() || `Could not copy ${p}`)
        try { return untar1(r.stdout, max) } catch (e) { throw new Error(`${p}: ${(e as Error).message}`) }
      }),
    async reset(agentId) {
      const name = boxName(agentId)
      clearTimeout(idle.get(agentId))
      idle.delete(agentId)
      await run(['rm', '-f', name]).catch((e) => console.warn('[box] rm failed:', errMsg(e)))
      await run(['volume', 'rm', '-f', name]).catch(() => {})
    },
  }
}
