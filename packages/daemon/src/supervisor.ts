import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { SPAWN_RETAIN } from '@tabs/protocol'
import type { SpawnRegistry } from './spawnreg.js'

/**
 * A coding session's `claude` outlives the daemon. The pipes cannot be handed to a new daemon, so each `replay` spawn runs under a tiny supervisor of its own (its own session, so a daemon's
 * death or restart never signals it): the supervisor starts the child in a process group of its own, owns its pipes, keeps the output the server has not committed yet, and listens on a unix
 * socket. The daemon talks to the child through that socket; a restarted daemon connects again (the registry says where), the server attaches at its committed offset and the turn goes on,
 * the same pid, nothing lost. Only an explicit stop (the server's `kill`) or the child's own exit ends it.
 * Plain CommonJS run with `process.execPath -e` (like the watchdog): the packaged daemon has no sibling script to run. Protocol: one JSON object per line.
 *   daemon -> supervisor: stdin {d: base64}, eof, kill {sig}, commit {off}, bye
 *   supervisor -> daemon: hello {pid, total, base}, out {s: 'o'|'e', off, d: base64}, exit {code, sig}
 */
export const SUPERVISOR_SOURCE = String.raw`
const fs = require('fs'), net = require('net'), cp = require('child_process')
process.on('SIGUSR2', () => giveUp()) // the daemon gave up on this start. Before the config is read: from then on there is a process to end
const cfg = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'))
try { fs.unlinkSync(process.argv[1]) } catch (e) {}
for (const s of ['SIGHUP', 'SIGINT', 'SIGTERM', 'SIGPIPE']) process.on(s, () => {}) // only the child's exit (or an explicit stop through the socket) ends this
const RETAIN = cfg.retain || 67108864
let base = 0, total = 0, held = 0, sock = null, exited = null, errRing = Buffer.alloc(0)
const chunks = []
let child = null
try { child = cp.spawn(cfg.command, cfg.args, { cwd: cfg.cwd, env: cfg.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] }) } catch (e) { exited = { code: 127, sig: null } }
const send = (m) => { if (sock && !sock.destroyed) { try { sock.write(JSON.stringify(m) + '\n') } catch (e) {} } }
if (child) {
  child.stdin.on('error', () => {})
  child.on('error', () => { if (!exited) { exited = { code: 127, sig: null }; send({ t: 'exit', code: 127, sig: null }) } })
  child.stdout.on('data', (b) => {
    chunks.push({ off: total, buf: b }); total += b.length; held += b.length
    send({ t: 'out', s: 'o', off: total - b.length, d: b.toString('base64') })
    if (held > RETAIN) child.stdout.pause()
  })
  child.stderr.on('data', (b) => { errRing = Buffer.concat([errRing, b]).subarray(-65536); send({ t: 'out', s: 'e', d: b.toString('base64') }) })
  child.on('close', (code, sig) => { exited = { code, sig }; send({ t: 'exit', code, sig }); if (!sock) idleTimer = setTimeout(() => process.exit(0), 48 * 3600 * 1000) })
}
let idleTimer = null
const commit = (off) => {
  if (off <= base) return
  while (chunks.length && chunks[0].off + chunks[0].buf.length <= off) { held -= chunks[0].buf.length; chunks.shift() }
  if (chunks.length && chunks[0].off < off) { const c = chunks[0], cut = off - c.off; chunks[0] = { off, buf: c.buf.subarray(cut) }; held -= cut }
  base = Math.min(off, total)
  if (child && held <= RETAIN / 2) child.stdout.resume()
}
const kill = (sig) => { if (child && child.pid) { try { process.kill(-child.pid, sig) } catch (e) { try { child.kill(sig) } catch (e2) {} } } }
const server = net.createServer((c) => {
  if (sock) sock.destroy()
  sock = c
  clearTimeout(idleTimer)
  c.on('error', () => {})
  c.on('close', () => { if (sock === c) { sock = null; if (exited) idleTimer = setTimeout(() => process.exit(0), 60000) } })
  send({ t: 'hello', pid: child ? child.pid : 0, total, base })
  for (const k of chunks) send({ t: 'out', s: 'o', off: k.off, d: k.buf.toString('base64') })
  if (errRing.length) send({ t: 'out', s: 'e', d: errRing.toString('base64') })
  if (exited) send({ t: 'exit', code: exited.code, sig: exited.sig })
  let buf = ''
  c.setEncoding('utf8')
  c.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1)
      let m; try { m = JSON.parse(line) } catch (e) { continue }
      if (m.op === 'stdin' && child && child.stdin.writable) child.stdin.write(Buffer.from(m.d, 'base64'))
      else if (m.op === 'eof' && child) child.stdin.end()
      else if (m.op === 'kill') kill(m.sig || 'SIGTERM')
      else if (m.op === 'commit') commit(Number(m.off) || 0)
      else if (m.op === 'bye') process.exit(0)
    }
  })
})
const giveUp = () => { kill('SIGKILL'); process.exit(1) } // nobody can reach this child: it must not run on alone
server.on('error', giveUp)
try { fs.unlinkSync(cfg.sock) } catch (e) {}
server.listen(cfg.sock, () => { try { fs.chmodSync(cfg.sock, 0o600) } catch (e) {} })
`

/** The child, as startSpawn sees it: streams, a pid, `exit`/`close`, `kill`; but really a socket to its supervisor. */
export class SupChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin: Writable
  pid: number | undefined
  private next = 0
  private done = false
  constructor(private sock: net.Socket) {
    super()
    this.stdin = new Writable({ write: (c: Buffer, _e, cb) => { this.op({ op: 'stdin', d: Buffer.from(c).toString('base64') }, cb) } })
    this.stdin.on('finish', () => this.op({ op: 'eof' }))
  }
  op(m: unknown, cb?: (e?: Error | null) => void): void { if (this.sock.destroyed) return cb?.(); this.sock.write(JSON.stringify(m) + '\n', cb) }
  kill(sig: NodeJS.Signals = 'SIGTERM'): boolean { this.op({ op: 'kill', sig }); return true }
  /** The server holds everything before `off` durably: the supervisor may forget it. */
  commit(off: number): void { this.op({ op: 'commit', off }) }
  /** The daemon is going away: close the socket, leave the process running. */
  detach(): void { this.done = true; this.sock.destroy() }
  /** The exit was handled: the supervisor can go. */
  bye(): void { this.op({ op: 'bye' }); this.sock.end() }
  /** Feed one supervisor message; returns true after `exit`. */
  feed(m: { t: string; s?: string; off?: number; d?: string; code?: number | null; sig?: string | null; pid?: number; base?: number }): void {
    if (m.t === 'out' && m.d !== undefined) {
      const b = Buffer.from(m.d, 'base64')
      if (m.s === 'e') { this.stderr.write(b); return }
      const off = m.off ?? this.next
      if (off + b.length <= this.next) return // a repeat
      this.stdout.write(off < this.next ? b.subarray(this.next - off) : b)
      this.next = off + b.length
    } else if (m.t === 'exit' && !this.done) {
      this.done = true
      let open = 2 // the exit is reported after everything the child wrote has been read (a paused stream waits: nothing is lost)
      const ended = (): void => { if (--open === 0) { this.emit('exit', m.code ?? null, m.sig ?? null); this.emit('close', m.code ?? null, m.sig ?? null) } }
      this.stdout.once('end', ended); this.stderr.once('end', ended)
      this.stdout.end(); this.stderr.end()
    }
  }
  lost(): void { if (!this.done) this.feed({ t: 'exit', code: 1, sig: null }) } // the supervisor itself died
  seed(base: number): void { this.next = base }
}

/** Connect to a supervisor's socket. Resolves after its hello (pid, where its retained output starts). */
export function connectSup(path: string, timeoutMs = 3000): Promise<{ child: SupChild; base: number; total: number }> {
  return new Promise((res, rej) => {
    const sock = net.connect(path)
    const timer = setTimeout(() => { sock.destroy(); rej(new Error('no answer from the supervisor')) }, timeoutMs)
    let child: SupChild | undefined
    let buf = ''
    sock.setEncoding('utf8')
    sock.on('error', (e) => { clearTimeout(timer); if (child) child.lost(); else rej(e) })
    sock.on('close', () => { clearTimeout(timer); if (child) child.lost(); else rej(new Error('closed')) })
    sock.on('data', (d: string) => {
      buf += d
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1)
        let m: { t: string; pid?: number; base?: number; total?: number }
        try { m = JSON.parse(line) } catch { continue }
        if (m.t === 'hello' && !child) {
          clearTimeout(timer)
          child = new SupChild(sock); child.pid = m.pid; child.seed(m.base ?? 0)
          res({ child, base: m.base ?? 0, total: m.total ?? 0 })
        } else child?.feed(m)
      }
    })
  })
}

export interface SupervisorHost {
  /** The system takes a socket at this spawn's path. Not in a data folder with a long path: its spawns run as plain children, which end with the daemon. */
  fits(id: string): boolean
  /** Start `command` under a new supervisor and connect to it. */
  launch(id: string, srv: string, spec: { command: string; args: string[]; cwd: string; env: Record<string, string> }): Promise<{ child: SupChild; base: number }>
  /** Supervised spawns a previous daemon left for server `srv`: connected again, ids dropped from the registry when their supervisor is gone. */
  adopt(srv: string): Promise<{ id: string; child: SupChild; base: number }[]>
  /** The spawn ended (or was stopped): its registry record and socket go. */
  done(id: string): void
}

/** The longest path a unix socket can have, in bytes. Linux takes all 108 of its field; on a Mac (104) the last one is left for the end mark, to be sure. */
export const SOCK_MAX = process.platform === 'linux' ? 108 : 103
/** How long a supervisor may take to come up. A busy computer needs a while for a new process; the server waits 40 s. */
const UP_MS = 15_000
/** Whether supervisors can run here (not Windows: unix sockets and process groups). */
export const supervisionAvailable = (env: NodeJS.ProcessEnv = process.env): boolean => process.platform !== 'win32' && env.TABS_DAEMON_NO_SUPERVISOR !== '1'

export function createSupervisorHost(root: string, reg: SpawnRegistry, log: (m: string) => void = () => {}, o: { node?: string; upMs?: number } = {}): SupervisorHost {
  const dir = join(root, 'sup')
  const sockOf = (id: string): string => join(dir, `${id.replace(/[^\w-]/g, '').slice(0, 24)}.sock`)
  const ready = (): void => { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700) }
  return {
    fits: (id) => Buffer.byteLength(sockOf(id)) <= SOCK_MAX,
    async launch(id, srv, spec) {
      ready()
      const sock = sockOf(id)
      reg.supervised(id, sock, srv) // BEFORE exec: a boot reconcile must never mistake this child for an orphan
      const cfg = join(dir, `${id.replace(/[^\w-]/g, '').slice(0, 24)}.cfg`)
      writeFileSync(cfg, JSON.stringify({ ...spec, sock, retain: SPAWN_RETAIN }), { mode: 0o600 })
      const c = spawn(o.node ?? process.execPath, ['-e', SUPERVISOR_SOURCE, cfg], { detached: true, stdio: 'ignore', cwd: spec.cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      let gone = false
      c.unref(); c.on('error', () => { gone = true }); c.on('exit', () => { gone = true })
      for (const end = Date.now() + (o.upMs ?? UP_MS); !gone && Date.now() < end;) { // the socket appears once the supervisor listens
        if (existsSync(sock)) { try { return await connectSup(sock) } catch { /* not listening yet */ } }
        await new Promise((r) => setTimeout(r, 30))
      }
      // The caller is told it did not start, so it must not start later with nobody in charge of it. The supervisor removes the config as it reads it: still there, it has started nothing.
      let idle = false
      try { unlinkSync(cfg); idle = true } catch { /* read */ }
      if (!gone) c.kill(idle ? 'SIGKILL' : 'SIGUSR2')
      reg.exited(id)
      throw new Error('the process supervisor did not start')
    },
    async adopt(srv) {
      const out: { id: string; child: SupChild; base: number }[] = []
      for (const r of reg.open()) {
        if (!r.sock || r.srv !== srv) continue
        try { const { child, base } = await connectSup(r.sock, 1500); out.push({ id: r.id, child, base }) } catch (e) {
          log(`supervised spawn ${r.id}: its supervisor is gone (${(e as Error).message}); dropping the record`)
          try { unlinkSync(r.sock) } catch { /* gone */ }
          reg.exited(r.id)
        }
      }
      return out
    },
    done(id) { for (const r of reg.open()) if (r.id === id && r.sock) { try { unlinkSync(r.sock) } catch { /* gone */ } } },
  }
}
