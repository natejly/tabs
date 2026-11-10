import type { ChildProcess } from 'node:child_process'
import { decodeFrom, decodeTo, encodeTo, type FromHelper, type ToHelper } from '../renderer/src/lib/notch'
import { captureExclusions } from './sck'

let ids: number[] = []
/** Window ids from the helper's last `ready` (sharingType none). Screen capture excludes these. */
export const notchWindowIds = (): number[] => ids.slice()
export const setNotchWindowIds = (n: readonly number[]): void => { ids = captureExclusions(n) }

export interface NotchProcDeps {
  spawn: (bin: string) => ChildProcess
  binary: () => Promise<string>
  onCmd: (m: FromHelper) => void
  /** Wait after the quit line before closing stdin. */
  quitMs?: number
  /** Wait after stdin closes before SIGTERM. */
  stdinMs?: number
  termMs?: number
  /** Wait before restarting a helper that died on its own (default 1 s, doubling, 5 tries). */
  restartMs?: number
  /** Called with the helper's lines after a respawn so the owner of the proc can resend settings. */
  onRestart?: () => void
}

function waitExit(p: ChildProcess, ms: number, dead: () => boolean): Promise<void> {
  if (dead()) return Promise.resolve()
  return new Promise((resolve) => {
    const t = setTimeout(() => { p.off('exit', on); resolve() }, ms)
    const on = () => { clearTimeout(t); resolve() }
    p.once('exit', on)
  })
}

/** JSON-lines helper. `stop` sends quit, then closes stdin, then signals. The helper also exits if stdin hits EOF. */
export function createNotchProc(d: NotchProcDeps) {
  let child: ChildProcess | null = null
  let gen = 0
  let buf = ''
  let pending: ToHelper[] = []
  let tries = 0
  let timer: NodeJS.Timeout | null = null

  function write(m: ToHelper): void {
    const line = encodeTo(m)
    const p = child
    if (!line || !p?.stdin?.writable) return
    p.stdin.write(`${line}\n`)
  }

  function take(line: string): void {
    const m = decodeFrom(line)
    if (!m) return
    if (m.op === 'ready') setNotchWindowIds(m.windows)
    d.onCmd(m)
  }

  function push(chunk: Buffer): void {
    buf += chunk.toString()
    if (buf.length > 64_000) buf = buf.slice(-16_000)
    let i = buf.indexOf('\n')
    while (i >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      take(line)
      i = buf.indexOf('\n')
    }
  }

  async function start(): Promise<void> {
    if (child) return
    const g = ++gen
    const bin = await d.binary()
    if (g !== gen || child) return
    const p = d.spawn(bin)
    if (g !== gen) { try { p.stdin?.end() } catch { /* closed */ } p.kill('SIGKILL'); return }
    child = p
    const born = Date.now()
    p.on('exit', () => {
      if (child !== p) return
      child = null
      setNotchWindowIds([])
      // A crash must not leave the pill gone until the next app launch.
      if (Date.now() - born > 30_000) tries = 0
      if (tries >= 5 || timer) return
      const wait = (d.restartMs ?? 1000) * 2 ** tries++
      timer = setTimeout(() => { timer = null; void start().then(() => d.onRestart?.()).catch(() => {}) }, wait)
    })
    p.stdout?.on('data', (b: Buffer) => push(b))
    p.on('error', () => { if (child === p) child = null })
    for (const m of pending) write(m)
    pending = pending.filter((m) => m.op !== 'reply' && m.op !== 'status') // one-shots: a restarted helper must not show stale lines
  }

  function send(m: ToHelper): void {
    if (m.op === 'state' || m.op === 'settings' || m.op === 'reply' || m.op === 'status') pending = pending.filter((x) => x.op !== m.op).concat(m)
    write(m)
  }

  /** An already validated line (the throttle holds the encoded state). */
  function sendLine(line: string): void {
    const m = decodeTo(line)
    if (m) send(m)
  }

  async function stop(): Promise<void> {
    gen++
    tries = 0
    if (timer) { clearTimeout(timer); timer = null }
    const p = child
    child = null
    pending = []
    setNotchWindowIds([])
    if (!p) return
    let dead = false
    p.once('exit', () => { dead = true })
    const isDead = () => dead
    try { p.stdin?.write(`${encodeTo({ v: 2, op: 'quit' })}\n`) } catch { /* closed */ }
    await waitExit(p, d.quitMs ?? 500, isDead)
    if (!isDead()) { try { p.stdin?.end() } catch { /* closed */ } await waitExit(p, d.stdinMs ?? 400, isDead) }
    if (!isDead()) { try { p.kill('SIGTERM') } catch { /* gone */ } await waitExit(p, d.termMs ?? 400, isDead) }
    if (!isDead()) { try { p.kill('SIGKILL') } catch { /* gone */ } await waitExit(p, 200, isDead) }
  }

  return { start, stop, send, sendLine, running: () => child !== null }
}

export type NotchProc = ReturnType<typeof createNotchProc>
