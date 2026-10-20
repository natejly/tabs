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
/** A Bot's Docker container ("the Bot's computer"). Injectable for tests. */
export interface Box {
  state(agentId: string): Promise<BoxState>
  exec(agentId: string, command: string, o?: BoxExecOpts): Promise<BoxExecResult>
  readFile(agentId: string, path: string): Promise<string>
  writeFile(agentId: string, path: string, content: string): Promise<void>
  list(agentId: string, path: string): Promise<string>
  reset(agentId: string): Promise<void>
}

export const boxName = (agentId: string): string => `grokbot-box-${agentId}`

interface RunOpts {
  input?: string
  signal?: AbortSignal
  killAfterMs?: number
  onChunk?: (s: string) => void
}
interface RunResult {
  stdout: string
  stderr: string
  /** stdout+stderr interleaved in arrival order, capped. */
  combined: string
  code: number | null
}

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

export function createDockerBox(image: string): Box {
  const ensuring = new Map<string, Promise<void>>()

  async function state(agentId: string): Promise<BoxState> {
    try {
      const r = await docker(['inspect', '-f', '{{.State.Running}}', boxName(agentId)])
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
        ? await docker(['start', name])
        : await docker(['run', '-d', '--name', name, '-v', `${name}:/home/box`, '-w', '/home/box', '--memory', '2g', '--cpus', '2', image, 'sleep', 'infinity'])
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

  async function exec(agentId: string, command: string, o: BoxExecOpts = {}): Promise<BoxExecResult> {
    await ensure(agentId)
    const sec = Math.max(1, Math.min(o.timeoutSec ?? 120, 3600))
    // `timeout` inside the container kills the command itself; the host-side kill is only a backstop.
    const r = await docker(['exec', boxName(agentId), 'timeout', '-k', '5', String(sec), 'bash', '-lc', command], {
      signal: o.signal,
      killAfterMs: (sec + 15) * 1000,
      onChunk: o.onChunk,
    })
    if (r.code === 124 || r.code === 137) return { output: `${r.combined}\n[timed out after ${sec}s]`, exitCode: r.code }
    return { output: r.combined, exitCode: r.code }
  }

  async function mustRun(agentId: string, args: string[], input?: string): Promise<string> {
    await ensure(agentId)
    const r = await docker(['exec', '-i', boxName(agentId), ...args], { input })
    if (r.code !== 0) throw new Error(r.stderr.trim() || `exit code ${r.code}`)
    return r.stdout
  }

  return {
    state,
    exec,
    readFile: (a, p) => mustRun(a, ['cat', '--', p]),
    writeFile: async (a, p, c) => {
      await mustRun(a, ['sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', p], c)
    },
    list: (a, p) => mustRun(a, ['ls', '-la', '--', p]),
    async reset(agentId) {
      const name = boxName(agentId)
      await docker(['rm', '-f', name]).catch((e) => console.warn('[box] rm failed:', errMsg(e)))
      await docker(['volume', 'rm', '-f', name]).catch(() => {})
    },
  }
}
