import { spawn } from 'node:child_process'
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
  reset(agentId: string): Promise<void>
  /** Streaming exec: argv runs directly (no shell) with stdin kept open. Optional so simple fakes need not implement it. */
  spawn?(agentId: string, argv: string[], o: BoxSpawnOpts): Promise<BoxProc>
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

/** H9: container hardening flags. No host mounts (only the named volume) and no env passthrough (no -e). */
export const HARDENING_FLAGS = [
  '--security-opt', 'no-new-privileges', '--pids-limit', '512', '--cap-drop', 'NET_RAW', '--cap-drop', 'SYS_ADMIN', '--label', 'grokbot.clone=1',
]
export const BOX_IDLE_MS = 15 * 60_000

export function createDockerBox(image: string, o: { idleMs?: number; docker?: DockerFn } = {}): Box {
  const run: DockerFn = o.docker ?? docker
  const idleMs = o.idleMs ?? BOX_IDLE_MS
  const ensuring = new Map<string, Promise<void>>()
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

  async function start(agentId: string): Promise<void> {
    const name = boxName(agentId)
    const s = await state(agentId)
    if (s === 'running') return
    if (s === 'unavailable') throw new Error('Docker is not available (is Docker running?). The box cannot start.')
    const r =
      s === 'stopped'
        ? await run(['start', name])
        : await run(['run', '-d', '--name', name, '-v', `${name}:/home/box`, '-w', '/home/box', '--memory', '2g', '--cpus', '2', ...HARDENING_FLAGS, image, 'sleep', 'infinity'])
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
    if (r.code === 124 || r.code === 137) return { output: `${r.combined}\n[timed out after ${sec}s]`, exitCode: r.code }
    return { output: r.combined, exitCode: r.code }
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
    async reset(agentId) {
      const name = boxName(agentId)
      clearTimeout(idle.get(agentId))
      idle.delete(agentId)
      await run(['rm', '-f', name]).catch((e) => console.warn('[box] rm failed:', errMsg(e)))
      await run(['volume', 'rm', '-f', name]).catch(() => {})
    },
  }
}
