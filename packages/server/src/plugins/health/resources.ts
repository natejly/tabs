import fs from 'node:fs'
import os from 'node:os'
import { opIo, type OpIo } from '../../iometer.js'
import { redact } from '../../redact.js'
import { mem } from '../claude-code/memory.js'
import { subtree, sys, type Proc } from './host.js'

/** Resource monitor (Diagnostics): the footprint of this server and its agents, the desktop app around it, and the monitor itself. Read-only `ps` snapshots; nothing here touches a process. */
export type Category = 'server' | 'provider' | 'terminal' | 'desktop-main' | 'renderer' | 'desktop-helper' | 'other'
export const CATEGORY_LABELS: Record<Category, string> = { server: 'Server', provider: 'Coding agents', terminal: 'Terminals', 'desktop-main': 'Desktop app', renderer: 'Renderers', 'desktop-helper': 'Desktop helpers', other: 'Other' }

export interface Footprint { cpu: number; rssMb: number; procs: number }
export interface ProcCat { pid: number; ppid: number; depth: number; category: Category; side: 'server' | 'desktop'; cpu: number; rssMb: number; command: string }
export interface Reading {
  t: number
  total: Footprint
  serverAgents: Footprint
  desktop: Footprint
  /** The monitor's own cost: milliseconds one reading took, and that as a share of one core over the sampling interval. */
  monitor: { ms: number; cpu: number }
  /** Disk throughput of the server and its children per second. `bytes` from /proc (Linux); `ops` is the server's own block operations (the one thing macOS lets Node read). */
  io?: { read: number; write: number; unit: 'bytes' | 'ops' }
  tree: ProcCat[]
}

const TERMINAL = /(^|\/)(-?)(zsh|bash|fish|sh|dash|nu|pwsh)( |$)|node-pty|pty-host/
const PROVIDER = /(^|[\/ ])(claude|codex|cursor-agent|opencode|gemini)( |$|\.)|claude-agent|@anthropic-ai\/claude|codex-cli/i
/** One process, one category. Electron's helpers name their kind on the command line. */
export function categorize(p: Pick<Proc, 'pid' | 'command'>, serverPid: number, desktopPid?: number): Category {
  if (p.pid === serverPid) return 'server'
  if (/--type=renderer|Helper \(Renderer\)/.test(p.command)) return 'renderer'
  if (/--type=(gpu-process|utility|zygote|crashpad-handler)|Helper( \((GPU|Plugin)\))?(\s|$)/.test(p.command)) return 'desktop-helper'
  if (p.pid === desktopPid) return 'desktop-main'
  if (TERMINAL.test(p.command)) return 'terminal'
  if (PROVIDER.test(p.command)) return 'provider'
  return 'other'
}

/** The nearest ancestor of the server that is the desktop app (Electron or Tabs), if the server runs inside it. */
export function findDesktop(procs: Proc[], serverPid: number): number | undefined {
  const by = new Map(procs.map((p) => [p.pid, p]))
  const seen = new Set<number>()
  for (let p = by.get(serverPid); p && !seen.has(p.pid); p = by.get(p.ppid)) {
    seen.add(p.pid)
    if (p.pid !== serverPid && /Electron|Tabs\.app|\/Tabs( |$)/i.test(p.command)) return p.pid
  }
  return undefined
}

const fp = (ps: { rssKb: number; cpu: number }[]): Footprint => ({ rssMb: Math.round(ps.reduce((n, p) => n + p.rssKb, 0) / 1024), cpu: Math.round(ps.reduce((n, p) => n + p.cpu, 0) * 10) / 10, procs: ps.length })

/** Split a process table into the server's side and the desktop's, each process in exactly one category. */
export function breakdown(procs: Proc[], serverPid = process.pid): { tree: ProcCat[]; serverAgents: Footprint; desktop: Footprint; total: Footprint; desktopPid?: number } {
  const desktopPid = findDesktop(procs, serverPid)
  const mine = subtree(procs, serverPid)
  const mineIds = new Set(mine.map((p) => p.pid))
  const theirs = desktopPid ? subtree(procs, desktopPid).filter((p) => !mineIds.has(p.pid)) : []
  const kids = new Map<number, Proc[]>()
  const all = [...mine, ...theirs]
  for (const p of all) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)!).push(p)
  const depths = new Map<number, number>()
  const walk = (pid: number, d: number) => { for (const k of (kids.get(pid) ?? []).sort((a, b) => a.pid - b.pid)) { if (depths.has(k.pid)) continue; depths.set(k.pid, d); walk(k.pid, d + 1) } }
  const roots = all.filter((p) => !all.some((q) => q.pid === p.ppid))
  for (const r of roots) { depths.set(r.pid, 0); walk(r.pid, 1) }
  const tree: ProcCat[] = all.map((p) => ({ pid: p.pid, ppid: p.ppid, depth: depths.get(p.pid) ?? 0, category: categorize(p, serverPid, desktopPid), side: mineIds.has(p.pid) ? 'server' : 'desktop', cpu: p.cpu, rssMb: Math.round(p.rssKb / 1024), command: redact(p.command).slice(0, 300) }))
  return { tree, serverAgents: fp(mine), desktop: fp(theirs), total: fp(all), ...(desktopPid ? { desktopPid } : {}) }
}

/** Bytes read and written by a pid since it started (Linux /proc). */
export const procIo = (pid: number): { read: number; write: number } | undefined => {
  try {
    const t = fs.readFileSync(`/proc/${pid}/io`, 'utf8')
    return { read: Number(/read_bytes: (\d+)/.exec(t)?.[1]), write: Number(/write_bytes: (\d+)/.exec(t)?.[1]) }
  } catch { return undefined }
}

/** Collection health: the monitor reports its own trouble instead of showing zeros. */
export interface Health { ok: boolean; lastOkAt?: number; lastError?: string; failures: number }
const health: Health = { ok: true, failures: 0 }
export const monitorHealth = (): Health => ({ ...health })

const HISTORY_MAX = 120
const readings: Reading[] = []
let lastIo: { t: number; read: number; write: number; unit: 'bytes' | 'ops' } | undefined
export const SAMPLE_MS = 30_000
export const resourceHistory = (windowMs: number, now = Date.now()): Omit<Reading, 'tree'>[] => readings.filter((r) => now - r.t <= windowMs).map(({ tree: _t, ...r }) => r)
export const latestReading = (): Reading | undefined => readings[readings.length - 1]
export const clearResources = (): void => { readings.length = 0; lastIo = undefined; Object.assign(health, { ok: true, failures: 0, lastOkAt: undefined, lastError: undefined }) }

/** Counters of everything under the server now, as a running total, so the next reading can turn it into a rate. */
function ioTotals(tree: ProcCat[], serverPid: number): { read: number; write: number; unit: 'bytes' | 'ops' } {
  let read = 0, write = 0, any = false
  for (const p of tree) if (p.side === 'server') { const io = procIo(p.pid); if (io) { read += io.read; write += io.write; any = true } }
  if (any) return { read, write, unit: 'bytes' }
  const ru = process.pid === serverPid ? process.resourceUsage() : undefined
  return { read: ru?.fsRead ?? 0, write: ru?.fsWrite ?? 0, unit: 'ops' }
}

/** Take one reading from a process table `ps` already produced. An empty table means `ps` failed. */
export function collect(procs: Proc[], now = Date.now(), startedMs = now, serverPid = process.pid): Reading | undefined {
  if (!procs.length) { Object.assign(health, { ok: false, failures: health.failures + 1, lastError: 'The process list came back empty (ps failed or was blocked).' }); return undefined }
  try {
    const b = breakdown(procs, serverPid)
    const io = ioTotals(b.tree, serverPid)
    const dt = lastIo && lastIo.unit === io.unit ? (now - lastIo.t) / 1000 : 0
    const rate = dt > 0 ? { read: Math.max(0, Math.round((io.read - lastIo!.read) / dt)), write: Math.max(0, Math.round((io.write - lastIo!.write) / dt)), unit: io.unit } : undefined
    lastIo = { t: now, ...io }
    const ms = Math.max(0, Date.now() - startedMs)
    const r: Reading = { t: now, total: b.total, serverAgents: b.serverAgents, desktop: b.desktop, monitor: { ms, cpu: Math.round((ms / SAMPLE_MS) * 1000) / 10 }, ...(rate ? { io: rate } : {}), tree: b.tree }
    readings.push(r)
    while (readings.length > HISTORY_MAX) readings.shift()
    Object.assign(health, { ok: true, failures: 0, lastOkAt: now, lastError: undefined })
    return r
  } catch (e) {
    Object.assign(health, { ok: false, failures: health.failures + 1, lastError: e instanceof Error ? e.message : String(e) })
    return undefined
  }
}

/** One reading now (the Retry button, and the first look when the page opens before any sample). */
export async function collectNow(): Promise<Reading | undefined> { const t0 = Date.now(); return collect(await sys.ps(), Date.now(), t0) }

/** What the server alone can say about the host: the desktop adds power source, thermal state and idle. */
export function serverHost(): { platform: string; cores: number; load1: number; memFreePct: number; uptimeSec: number } {
  return { platform: process.platform, cores: os.cpus().length, load1: Math.round(os.loadavg()[0]! * 100) / 100, memFreePct: Math.round(mem.level()), uptimeSec: Math.round(os.uptime()) }
}

export const operations = (): OpIo[] => opIo()
