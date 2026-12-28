import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { linuxStat, processIdentity } from './identity.js'
import type { Watchdog } from './watchdog.js'

/**
 * Durable registry of the processes this daemon spawned, so a daemon that was SIGKILLed (its `exit` handler never ran)
 * can find and stop the children it left behind. Same style as journal.ts: append-only JSONL, fsynced per record.
 *   i = intent (BEFORE exec), p = pid + process identity (right after exec), x = tombstone (child gone or reaped).
 * Env marker: every spawn carries BOATHOUSE_SPAWN_ID=<requestId>, the only handle on a child exec'd between `i` and `p`.
 */
export const SPAWNREG_FILE = 'spawn-registry.jsonl'
export const SPAWN_MARKER = 'BOATHOUSE_SPAWN_ID'
const KILL_GRACE_MS = 2000

export interface SpawnRec { id: string; sid?: string; /** Supervised spawn: its supervisor's socket, the server (key) it belongs to and the app's entry for that server (`bid`; 'local' = this computer's own). Never reaped: it is meant to outlive this daemon. */ sock?: string; srv?: string; bid?: string; boot: string; dpid?: number; at: number; pid?: number; pgid?: number; ident?: string }
export interface SpawnRegistry {
  intent(id: string, sid?: string): void
  /** Before exec: this spawn runs under a supervisor listening on `sock` for server `srv` (the app's entry `bid`). */
  supervised(id: string, sock: string, srv: string, bid?: string): void
  spawned(id: string, pid: number, pgid: number, ident: string | null): void
  exited(id: string): void
  /** Records that were not tombstoned. */
  open(): SpawnRec[]
  compact(): void
}
export interface SpawnRegOpts { bootId: string; now?: () => number; ownPid?: number }

/** What the executor/spawn code calls; the daemon wires it to the registry plus the watchdog. */
export interface SpawnGuard {
  /** Before exec. Throws when the record cannot be made durable (the spawn is then refused). */
  intent(id: string, sid?: string): void
  /** Right after exec, synchronously. */
  spawned(id: string, pid: number): void
  exited(id: string): void
}

export function createSpawnRegistry(root: string, o: SpawnRegOpts): SpawnRegistry {
  const file = join(root, SPAWNREG_FILE)
  const now = o.now ?? Date.now
  const recs = new Map<string, SpawnRec>()
  const append = (rec: unknown) => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const fd = openSync(file, 'a', 0o600)
    try { writeSync(fd, JSON.stringify(rec) + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
  }
  // a torn last line (crash mid-write) is skipped; every earlier record was fsynced
  try {
    for (const l of readFileSync(file, 'utf8').split('\n')) {
      if (!l) continue
      let r: any
      try { r = JSON.parse(l) } catch { continue }
      if (!r || typeof r.id !== 'string') continue
      if (r.k === 'i') recs.set(r.id, { id: r.id, boot: String(r.boot), at: Number(r.at) || 0, ...(r.sid ? { sid: String(r.sid) } : {}), ...(Number.isInteger(r.dpid) ? { dpid: r.dpid } : {}) })
      else if (r.k === 'p') { const e = recs.get(r.id); if (e) recs.set(r.id, { ...e, pid: Number(r.pid), pgid: Number(r.pgid), ...(r.ident ? { ident: String(r.ident) } : {}) }) }
      else if (r.k === 's') { const e = recs.get(r.id); if (e) recs.set(r.id, { ...e, sock: String(r.sock), srv: String(r.srv), ...(r.bid ? { bid: String(r.bid) } : {}) }) }
      else if (r.k === 'x') recs.delete(r.id)
    }
  } catch { /* none yet */ }

  return {
    intent(id, sid) {
      const at = now()
      append({ k: 'i', id, boot: o.bootId, dpid: o.ownPid ?? process.pid, at, ...(sid ? { sid } : {}) })
      recs.set(id, { id, boot: o.bootId, dpid: o.ownPid ?? process.pid, at, ...(sid ? { sid } : {}) })
    },
    supervised(id, sock, srv, bid) {
      append({ k: 's', id, sock, srv, ...(bid ? { bid } : {}) })
      const e = recs.get(id)
      if (e) recs.set(id, { ...e, sock, srv, ...(bid ? { bid } : {}) })
    },
    spawned(id, pid, pgid, ident) {
      append({ k: 'p', id, pid, pgid, ...(ident ? { ident } : {}) })
      const e = recs.get(id)
      if (e) recs.set(id, { ...e, pid, pgid, ...(ident ? { ident } : {}) })
    },
    exited(id) {
      if (!recs.has(id)) return
      append({ k: 'x', id, at: now() })
      recs.delete(id)
    },
    open: () => [...recs.values()],
    /** Rewrite with only the open records (atomic): the file stays bounded. */
    compact() {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.tmp`
      const fd = openSync(tmp, 'w', 0o600)
      try {
        for (const e of recs.values()) {
          writeSync(fd, JSON.stringify({ k: 'i', id: e.id, boot: e.boot, dpid: e.dpid, at: e.at, ...(e.sid ? { sid: e.sid } : {}) }) + '\n')
          if (e.sock) writeSync(fd, JSON.stringify({ k: 's', id: e.id, sock: e.sock, srv: e.srv, ...(e.bid ? { bid: e.bid } : {}) }) + '\n')
          if (e.pid) writeSync(fd, JSON.stringify({ k: 'p', id: e.id, pid: e.pid, pgid: e.pgid, ...(e.ident ? { ident: e.ident } : {}) }) + '\n')
        }
        fsyncSync(fd)
      } finally { closeSync(fd) }
      renameSync(tmp, file)
    },
  }
}

export interface ReapDeps {
  identity?: (pid: number) => string | null
  kill?: (pid: number, sig: NodeJS.Signals | 0) => void
  sleep?: (ms: number) => Promise<void>
  graceMs?: number
  /** pids of processes carrying `BOATHOUSE_SPAWN_ID=<id>`, same uid, with ppid; Linux only (macOS cannot read another process's environ). */
  scan?: (marker: string) => { pid: number; ppid: number; pgid: number }[]
  alive?: (pid: number) => boolean
  ownPid?: number
  log?: (m: string) => void
}

const defaultKill = (pid: number, sig: NodeJS.Signals | 0) => { process.kill(pid, sig) }
const defaultAlive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }

/** Linux: processes of this uid whose environ holds the exact marker. */
export function scanEnviron(marker: string, readDir: (p: string) => string[] = (p) => readdirSync(p), read: (p: string) => Buffer = (p) => readFileSync(p)): { pid: number; ppid: number; pgid: number }[] {
  if (process.platform !== 'linux') return [] // macOS: no /proc, and ps cannot show another process's environment reliably
  const out: { pid: number; ppid: number; pgid: number }[] = []
  const want = Buffer.from(marker + '\0')
  for (const n of readDir('/proc')) {
    if (!/^\d+$/.test(n)) continue
    try {
      const env = Buffer.concat([Buffer.from('\0'), read(`/proc/${n}/environ`)]) // unreadable (other uid) throws: skipped
      if (!env.includes(Buffer.concat([Buffer.from('\0'), want]))) continue // whole entry: BOATHOUSE_SPAWN_ID=abc must not match ...=abcd
      const st = linuxStat(Number(n))
      if (st) out.push({ pid: Number(n), ...st })
    } catch { /* gone or not ours */ }
  }
  return out
}

/**
 * Boot backstop: stop children a previous daemon process left behind (it was SIGKILLed and so was its watchdog, or the
 * watchdog never started). Returns the requestIds it killed. A pid whose identity does not match its record is never signalled:
 * the pid was reused by an unrelated process, or the child is long gone.
 */
export async function reapOrphans(reg: SpawnRegistry, bootId: string, d: ReapDeps = {}): Promise<string[]> {
  const identity = d.identity ?? ((pid: number) => processIdentity(pid))
  const kill = d.kill ?? defaultKill
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const alive = d.alive ?? defaultAlive
  const scan = d.scan ?? scanEnviron
  const own = d.ownPid ?? process.pid
  const grace = d.graceMs ?? KILL_GRACE_MS
  const reaped: string[] = []
  type Target = { id: string; pid: number; pgid: number; ident: string; group: boolean }
  const targets: Target[] = []
  const tombs: string[] = []
  for (const r of reg.open()) {
    if (r.sock) continue // supervised: meant to outlive a daemon; boot adoption connects to it (supervisor.ts)
    if (r.boot === bootId) continue // this process's own (cannot happen at boot)
    if (r.pid && r.ident) {
      // a leader-only match is enough: the group id cannot be recycled while the leader (or any member) lives
      if (identity(r.pid) === r.ident) targets.push({ id: r.id, pid: r.pid, pgid: r.pgid ?? r.pid, ident: r.ident, group: (r.pgid ?? r.pid) === r.pid })
      else d.log?.(`spawn ${r.id}: pid ${r.pid} is gone or reused; not touching it`)
      tombs.push(r.id)
    } else if (!r.pid) {
      // died between intent and the pid record: a child may have been exec'd. Find it by its env marker, only if its parent is gone.
      for (const p of scan(`${SPAWN_MARKER}=${r.id}`)) {
        if (p.pid === own) continue
        const orphaned = p.ppid === 1 || !(r.dpid && alive(r.dpid)) // reparented to init, or (a subreaper such as systemd --user takes it instead) the old daemon is dead. A live daemon's own child is left alone
        const ident = identity(p.pid)
        if (!orphaned || !ident) continue
        targets.push({ id: r.id, pid: p.pid, pgid: p.pgid, ident, group: p.pgid === p.pid })
      }
      tombs.push(r.id)
    } else tombs.push(r.id) // pid without identity (could not be read): cannot be verified, so never signalled
  }
  const send = (t: Target, sig: NodeJS.Signals) => {
    if (identity(t.pid) !== t.ident) return false // re-check right before the signal
    try { kill(t.group ? -t.pgid : t.pid, sig); return true } catch { return false }
  }
  const hit = targets.filter((t) => send(t, 'SIGTERM'))
  if (hit.length) {
    const t0 = Date.now()
    while (Date.now() - t0 < grace && hit.some((t) => identity(t.pid) === t.ident)) await sleep(50)
    for (const t of hit) send(t, 'SIGKILL') // a still-matching leader; members of a group whose leader already left are not reachable safely
  }
  for (const t of hit) if (!reaped.includes(t.id)) reaped.push(t.id)
  for (const id of tombs) reg.exited(id)
  reg.compact()
  return reaped
}

/** Registry + watchdog as one guard. Test knob BOATHOUSE_TEST_STALL_BEFORE_PID_MS widens the intent -> pid-record window so a test can SIGKILL the daemon inside it. */
export function createGuard(reg: SpawnRegistry, wd: Watchdog, d: { identity?: (pid: number) => string | null } = {}): SpawnGuard {
  const identity = d.identity ?? ((pid: number) => processIdentity(pid))
  return {
    intent: (id, sid) => reg.intent(id, sid),
    spawned(id, pid) {
      const stall = Number(process.env.BOATHOUSE_TEST_STALL_BEFORE_PID_MS)
      if (stall > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, stall)
      const ident = identity(pid)
      try { reg.spawned(id, pid, pid, ident) } catch { /* the watchdog still guards it */ }
      if (ident) wd.track(id, pid, pid, ident)
    },
    exited(id) {
      wd.untrack(id)
      try { reg.exited(id) } catch { /* best effort: a stale record only costs an identity check at boot */ }
    },
  }
}
