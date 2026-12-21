import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { promisify } from 'node:util'
import type { HeavyAgent, HostPressure, MachinePressure, PressureIssue } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { machineLoad } from '../../machineload.js'
import { redact } from '../../redact.js'
import { freeBytes } from '../../uploads/blobs.js'
import { DISK_BACKUP_MIN_FREE, DISK_WARN_FREE, GB } from '../../uploads/limits.js'
import { HttpError } from '../../util.js'
import { mem } from '../claude-code/memory.js'
import { sessions } from '../claude-code/store.js'

const run = promisify(execFile)

export interface Proc { pid: number; ppid: number; cpu: number; rssKb: number; command: string }
/** `ps -A -o pid=,ppid=,pcpu=,rss=,command=` (macOS and Linux): one process a line. */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), cpu: Number(m[3]), rssKb: Number(m[4]), command: m[5]! })
  }
  return procs
}
/** The process and everything under it. */
export function subtree(procs: Proc[], root: number): Proc[] {
  const kids = new Map<number, Proc[]>()
  for (const p of procs) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)!).push(p)
  const out: Proc[] = []
  const seen = new Set<number>()
  const walk = (pid: number) => {
    if (seen.has(pid)) return
    seen.add(pid)
    const me = procs.find((p) => p.pid === pid)
    if (me) out.push(me)
    for (const k of kids.get(pid) ?? []) walk(k.pid)
  }
  walk(root)
  return out
}
export const total = (ps: Proc[]): { rssMb: number; cpu: number } => ({ rssMb: Math.round(ps.reduce((n, p) => n + p.rssKb, 0) / 1024), cpu: Math.round(ps.reduce((n, p) => n + p.cpu, 0) * 10) / 10 })

/** Test seam. */
export const sys = {
  ps: async (): Promise<Proc[]> => { try { return parsePs((await run('ps', ['-A', '-o', 'pid=,ppid=,pcpu=,rss=,command='], { maxBuffer: 16 << 20, timeout: 5000 })).stdout) } catch { return [] } },
  io: (): number | undefined => { try { return Number(/some avg10=([\d.]+)/.exec(fs.readFileSync('/proc/pressure/io', 'utf8'))?.[1]) } catch { return undefined } }, // Linux pressure-stall info; macOS has none
  alive: (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } },
  kill: (pid: number, sig: NodeJS.Signals): void => { try { process.kill(pid, sig) } catch { /* gone */ } },
}

export interface Reading { memFreePct: number; diskFreeGb: number; cpuLoad: number; ioPct?: number }
/** The notices a reading earns, worst first. Thresholds: memory under 15% free (critical under 7%), disk under the warn and backup floors, load above 1.5 per core (critical 3), I/O stall above 25% (critical 50). */
export function issuesOf(r: Reading): PressureIssue[] {
  const out: PressureIssue[] = []
  if (r.memFreePct < 15) out.push({ kind: 'memory', level: r.memFreePct < 7 ? 'critical' : 'warn', label: 'Low on memory' })
  const free = r.diskFreeGb * GB
  if (free < DISK_WARN_FREE) out.push({ kind: 'disk', level: free < DISK_BACKUP_MIN_FREE ? 'critical' : 'warn', label: 'Almost out of disk space' })
  if (r.cpuLoad > 1.5) out.push({ kind: 'cpu', level: r.cpuLoad > 3 ? 'critical' : 'warn', label: 'Machine overloaded' })
  if (r.ioPct !== undefined && r.ioPct > 25) out.push({ kind: 'io', level: r.ioPct > 50 ? 'critical' : 'warn', label: 'Disk I/O waits' })
  return out.sort((a, b) => Number(b.level === 'critical') - Number(a.level === 'critical'))
}

/** The coding sessions of this computer, biggest first, each with its process tree's memory and CPU. */
export function heaviest(procs: Proc[], rows: { id: string; title: string; pid?: number; machineId?: string }[], top = 5): HeavyAgent[] {
  const out: HeavyAgent[] = []
  for (const r of rows) {
    if (!r.pid) continue
    const t = total(subtree(procs, r.pid))
    if (t.rssMb > 0) out.push({ sessionId: r.id, title: r.title.slice(0, 120), pid: r.pid, ...t, ...(r.machineId ? { machineId: r.machineId } : {}) })
  }
  return out.sort((a, b) => b.rssMb - a.rssMb || b.cpu - a.cpu).slice(0, top)
}

// The runner is loaded on use: importing it at the top of this file runs the claude-code plugin's module cycle before this plugin's own.
const runner = () => import('../claude-code/runner.js')
const liveRows = async (ctx: Ctx) => { const { livePid } = await runner(); return sessions(ctx).list().filter((s) => s.live && !s.discardedAt && !s.machineId && !s.remote).map((s) => ({ id: s.id, title: s.title, pid: livePid(ctx, s.id) ?? s.pid })) }

export async function localPressure(ctx: Ctx, procs?: Proc[]): Promise<MachinePressure> {
  const cores = Math.max(1, os.cpus().length)
  const r: Reading = { memFreePct: Math.round(mem.level()), diskFreeGb: Math.round((freeBytes(ctx.cfg.dataRoot) / GB) * 10) / 10, cpuLoad: Math.round((os.loadavg()[0]! / cores) * 100) / 100, ...(sys.io() !== undefined ? { ioPct: sys.io() } : {}) }
  return { machineId: 'local', label: os.hostname(), local: true, issues: issuesOf(r), heaviest: heaviest(procs ?? (await sys.ps()), await liveRows(ctx)), memFreePct: r.memFreePct, diskFreeGb: r.diskFreeGb, cpuLoad: r.cpuLoad, at: Date.now() }
}

const STALE_LOAD_MS = 90_000
/** Every computer's trouble: this one measured now, the others from what their daemon last reported. A report older than 90 s is dropped (the computer is offline or its daemon is old). */
export async function hostPressure(ctx: Ctx, now = Date.now()): Promise<HostPressure> {
  const local = await localPressure(ctx)
  const machines: MachinePressure[] = [local]
  const roomy: HostPressure['roomy'] = []
  for (const m of ctx.bridge.listMachines()) {
    if (m.home || !m.online) continue
    const l = machineLoad(m.machineId)
    if (!l || now - l.at > STALE_LOAD_MS) continue
    const issues = issuesOf({ memFreePct: l.load.memFreePct, diskFreeGb: l.load.diskFreeGb, cpuLoad: l.load.cpuLoad / l.load.cores })
    const label = m.label || m.hostLabel || m.machineId
    const rows = sessions(ctx).list().filter((s) => s.live && s.machineId === m.machineId).map((s) => ({ id: s.id, title: s.title, pid: s.pid, machineId: m.machineId }))
    const byPid = new Map((l.load.agents ?? []).map((a) => [a.pid, a]))
    const heavy: HeavyAgent[] = rows.flatMap((r) => { const a = r.pid ? byPid.get(r.pid) : undefined; return a ? [{ sessionId: r.id, title: r.title.slice(0, 120), pid: a.pid, rssMb: a.rssMb, cpu: a.cpu, machineId: m.machineId }] : [] }).sort((a, b) => b.rssMb - a.rssMb).slice(0, 5)
    machines.push({ machineId: m.machineId, label, local: false, issues, heaviest: heavy, memFreePct: l.load.memFreePct, diskFreeGb: l.load.diskFreeGb, cpuLoad: Math.round((l.load.cpuLoad / l.load.cores) * 100) / 100, at: l.at })
    if (!issues.length) roomy.push({ machineId: m.machineId, label })
  }
  return { machines, roomy }
}

/** Force stop one session: end it the usual way (so its record says stopped), then SIGKILL whatever of its process tree is still there. Owner-only caller. */
export async function forceStop(ctx: Ctx, sessionId: string): Promise<{ killed: number }> {
  const s = sessions(ctx).get(sessionId)
  if (!s) throw new HttpError(404, 'No such session')
  const { livePid } = await runner()
  const { endSession } = await import('../claude-code/endsession.js')
  const pid = s.machineId || s.remote ? undefined : livePid(ctx, sessionId) ?? s.pid
  const before = pid ? subtree(await sys.ps(), pid) : []
  await endSession(ctx, sessionId, { by: 'owner' }).catch(() => {})
  let killed = 0
  const now = await sys.ps()
  for (const p of before) if (now.some((q) => q.pid === p.pid && q.command === p.command)) { sys.kill(p.pid, 'SIGKILL'); killed++ } // same pid and same command: not a reused pid
  ctx.audit.log('force_stop_session', undefined, { sessionId, killed })
  return { killed }
}

export interface ProcRow { pid: number; ppid: number; depth: number; cpu: number; rssMb: number; command: string }
/** The server's child processes as a tree (depth-first), commands redacted. The server itself is not listed: it cannot be signalled from here. */
export function childTree(procs: Proc[], root = process.pid): ProcRow[] {
  const kids = new Map<number, Proc[]>()
  for (const p of procs) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)!).push(p)
  const out: ProcRow[] = []
  const seen = new Set<number>([root])
  const walk = (pid: number, depth: number) => {
    for (const k of (kids.get(pid) ?? []).sort((a, b) => a.pid - b.pid)) {
      if (seen.has(k.pid)) continue
      seen.add(k.pid)
      out.push({ pid: k.pid, ppid: k.ppid, depth, cpu: k.cpu, rssMb: Math.round(k.rssKb / 1024), command: redact(k.command).slice(0, 300) })
      walk(k.pid, depth + 1)
    }
  }
  walk(root, 0)
  return out
}

/** SIGINT or SIGKILL one of the server's own descendants (never another process, never the server). Returns false when the pid is not one. */
export async function signalChild(pid: number, signal: 'SIGINT' | 'SIGKILL', root = process.pid): Promise<boolean> {
  if (!childTree(await sys.ps(), root).some((r) => r.pid === pid)) return false
  sys.kill(pid, signal)
  return true
}

/** Process history: the server's tree (itself and its children) sampled every 30 s, an hour kept. */
export interface Sample { t: number; cpu: number; rssMb: number; procs: number }
const history: Sample[] = []
export const HISTORY_MAX = 120
export async function sample(now = Date.now(), root = process.pid, procs?: Proc[]): Promise<Sample> {
  const t = subtree(procs ?? (await sys.ps()), root)
  const s = { t: now, ...total(t), procs: t.length }
  history.push(s)
  while (history.length > HISTORY_MAX) history.shift()
  return s
}
export const historySince = (windowMs: number, now = Date.now()): Sample[] => history.filter((s) => now - s.t <= windowMs)
export const clearHistory = (): void => { history.length = 0 }

/** What a Bot reads after a start: when its computer is struggling, how, and which other computer has room (host pressure, the same load the sidebar shows). Empty when all is well. */
export async function loadNote(ctx: Ctx, machineId?: string): Promise<string> {
  const p = await hostPressure(ctx)
  const here = p.machines.find((m) => (machineId ? m.machineId === machineId : m.local))
  if (!here?.issues.length) return ''
  const room = p.roomy.filter((r) => r.machineId !== here.machineId).map((r) => r.label)
  return ` Note: ${here.local ? 'this computer' : here.label} is struggling (${here.issues.map((i) => i.label.toLowerCase()).join(', ')}).${room.length ? ` ${room.join(', ')} ${room.length > 1 ? 'have' : 'has'} room: start the next session there with \`machine\`.` : ''}`
}
