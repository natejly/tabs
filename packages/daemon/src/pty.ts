import { chmodSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'

/** The slice of node-pty this uses (a test swaps in a fake). */
export interface PtyLike {
  pid: number
  onData(cb: (d: string) => void): unknown
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): unknown
  write(d: string): void
  resize(c: number, r: number): void
  kill(sig?: string): void
  pause(): void
  resume(): void
}
export interface PtyModule { spawn(cmd: string, args: string[], o: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> }): PtyLike }

let mod: PtyModule | null | undefined
/** node-pty when it loads on this computer (optional dependency; N-API prebuilds), else null. `set` is the test seam. */
export const ptyModule = {
  /** Test seam: false = pretend script(1) is missing. */
  script: true,
  set(m: PtyModule | null | undefined) { mod = m },
  get(): PtyModule | null {
    if (mod !== undefined) return mod
    try {
      const req = createRequire(import.meta.url)
      const m = req('node-pty') as PtyModule
      const dir = dirname(req.resolve('node-pty/package.json'))
      for (const d of ['build/Release', 'build/Debug', `prebuilds/${process.platform}-${process.arch}`]) { try { chmodSync(join(dir, d, 'spawn-helper'), 0o755) } catch { /* not in this layout */ } }
      mod = m
    } catch { mod = null }
    return mod
  },
}

/** What startSpawn needs of a child, shaped like ChildProcess. A pty has one stream: stderr stays empty. */
export class PtyChild extends EventEmitter {
  pid: number
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin: Writable
  constructor(private p: PtyLike) {
    super()
    this.pid = p.pid
    this.stdin = new Writable({ decodeStrings: false, write: (c, _e, cb) => { try { p.write(String(c)) } catch { /* gone */ } cb() }, final: (cb) => { try { p.write('\x04') } catch { /* gone */ } cb() } })
    p.onData((d) => { if (!this.stdout.write(d)) { p.pause(); this.stdout.once('drain', () => p.resume()) } })
    p.onExit((e) => { this.stdout.end(); this.stderr.end(); this.emit('exit', e.signal ? null : e.exitCode, e.signal ? 'SIGHUP' : null); this.emit('close', e.signal ? null : e.exitCode, e.signal ? 'SIGHUP' : null) })
    setImmediate(() => this.emit('spawn'))
  }
  resize(c: number, r: number) { try { this.p.resize(c, r) } catch { /* gone */ } }
  kill(sig?: NodeJS.Signals) { try { this.p.kill(sig) } catch { /* gone */ } return true }
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** `script` as the pty when node-pty is missing (Linux only: util-linux runs with a pipe on stdin; BSD/macOS script(1) needs a tty there, so macOS goes to line mode). The size is set once; there is no resize through it. */
export function scriptArgv(cmd: string, args: string[], cols: number, rows: number): { cmd: string; args: string[] } {
  return { cmd: 'script', args: ['-qfc', `stty cols ${cols} rows ${rows} 2>/dev/null; exec ${[cmd, ...args].map(q).join(' ')}`, '/dev/null'] }
}
