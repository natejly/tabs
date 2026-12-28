import { spawn, type ChildProcess } from 'node:child_process'
import { helperNode } from './node.js'

/**
 * Why a watchdog and not re-adoption: node has no PR_SET_PDEATHSIG, so a SIGKILLed daemon leaves its detached children
 * running. They cannot be adopted by the next daemon: their stdout/stderr pipes (or the pty master) died with the old
 * daemon's fds, so output cannot be re-attached, and claude would get EPIPE on its next write anyway. So we kill them:
 * the server fails the spawn (HELPER_RESTARTED) and the session resumes cleanly through the normal resume path.
 *
 * One small helper process per daemon, in its own session (detached), connected by a stdio pipe. The daemon tells it
 * `track`/`untrack`. When the pipe closes (EOF on stdin, reliable even on SIGKILL) it verifies each tracked process
 * identity (pid reuse safe) and SIGTERMs, then SIGKILLs, the tracked process GROUPS, then exits.
 *
 * It is plain CommonJS run with `node -e`, not a file: the packaged daemon is one esbuild bundle inside an asar run as an
 * Electron utility process, where a sibling script has no stable path. Which node: helperNode.
 * Its identity code must match identity.ts (a test compares them).
 */
export const WATCHDOG_SOURCE = String.raw`
const fs = require('fs'), cp = require('child_process')
const identity = (pid) => {
  try {
    if (process.platform === 'linux') {
      const s = fs.readFileSync('/proc/' + pid + '/stat', 'utf8')
      const f = s.slice(s.lastIndexOf(')') + 1).trim().split(/\s+/)
      if (!f[19] || !/^\d+$/.test(f[19])) return null
      return 'linux:' + fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() + ':' + f[19]
    }
    const o = cp.execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: Object.assign({}, process.env, { LC_ALL: 'C' }), stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim()
    return o ? 'ps:' + o : null
  } catch (e) { return null }
}
if (process.argv[1] === 'identity') { process.stdout.write(String(identity(Number(process.argv[2])))); process.exit(0) }
const tracked = new Map()
for (const s of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(s, () => {}) // only the daemon's death (EOF) ends this
const send = (t, sig) => { if (identity(t.pid) !== t.ident) return false; try { process.kill(t.group ? -t.pgid : t.pid, sig); return true } catch (e) { return false } }
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    try {
      const m = JSON.parse(line)
      if (m.op === 'track' && m.ident) tracked.set(m.key, { pid: m.pid, pgid: m.pgid, ident: m.ident, group: m.pgid === m.pid })
      else if (m.op === 'untrack') tracked.delete(m.key)
    } catch (e) { /* ignore a torn line */ }
  }
})
let ending = false
const daemonGone = () => {
  if (ending) return
  ending = true
  const hit = [...tracked.values()].filter((t) => send(t, 'SIGTERM'))
  if (!hit.length) process.exit(0)
  const t0 = Date.now()
  const iv = setInterval(() => {
    const left = hit.filter((t) => identity(t.pid) === t.ident)
    if (!left.length) process.exit(0)
    if (Date.now() - t0 >= 2000) { for (const t of left) send(t, 'SIGKILL'); process.exit(0) }
  }, 100)
}
process.stdin.on('end', daemonGone)
process.stdin.on('close', daemonGone)
process.stdin.on('error', daemonGone)
`

export interface Watchdog {
  track(key: string, pid: number, pgid: number, ident: string): void
  untrack(key: string): void
  close(): void
  /** Test: the helper's pid (undefined when disabled or it failed to start). */
  readonly pid: number | undefined
}
export interface WatchdogOpts { log?: (m: string) => void; env?: NodeJS.ProcessEnv; node?: ReturnType<typeof helperNode> }

const NOOP: Watchdog = { track() {}, untrack() {}, close() {}, pid: undefined }

/** Start the helper. Disabled (a no-op) on Windows, with TABS_DAEMON_NO_WATCHDOG=1 (tests), or when it cannot start (no Node on this computer): the boot reconcile is then the only guard. */
export function startWatchdog(o: WatchdogOpts = {}): Watchdog {
  const env = o.env ?? process.env
  if (env.TABS_DAEMON_NO_WATCHDOG === '1' || process.platform === 'win32') return NOOP
  const tracked = new Map<string, { pid: number; pgid: number; ident: string }>()
  let child: ChildProcess | undefined
  let closed = false
  let restarts = 0
  const write = (m: unknown) => { try { child?.stdin?.write(JSON.stringify(m) + '\n') } catch { /* it died: respawned below */ } }
  const start = (node: string) => {
    try {
      const c = spawn(node, ['-e', WATCHDOG_SOURCE], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
      child = c
      c.stdin!.on('error', () => { /* EPIPE: it died */ })
      c.on('error', (e) => { o.log?.(`watchdog failed to start: ${e.message}`); if (child === c) child = undefined })
      c.on('exit', () => {
        if (child !== c) return
        child = undefined
        if (closed || restarts >= 5) return
        restarts++
        start(node) // it died under a live daemon
      })
      c.unref(); (c.stdin as unknown as { unref?: () => void }).unref?.() // never keeps the daemon alive
      for (const [key, t] of tracked) write({ op: 'track', key, ...t }) // what was started before it
    } catch (e) { o.log?.(`watchdog failed to start: ${(e as Error).message}`) }
  }
  const node = o.node ?? helperNode()
  if (typeof node === 'string') start(node)
  else void node.then((n) => { if (n) start(n); else o.log?.('no watchdog: this computer has no Node.js 18 or newer to run it') })
  return {
    get pid() { return child?.pid },
    track(key, pid, pgid, ident) { tracked.set(key, { pid, pgid, ident }); write({ op: 'track', key, pid, pgid, ident }) },
    untrack(key) { tracked.delete(key); write({ op: 'untrack', key }) },
    close() { closed = true }, // the pipe stays open until this process exits: closing it here would kill children of a daemon that is still draining
  }
}
