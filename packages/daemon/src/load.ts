import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { promisify } from 'node:util'
import type { HostLoad } from '@boathouse/protocol'

const run = promisify(execFile)
const GB = 1024 ** 3

/** Percent of memory the OS can still hand out: macOS's own memory-pressure level, Linux MemAvailable, else free/total. */
function memFreePct(): number {
  try {
    if (process.platform === 'darwin') { const n = Number(execFileSync('sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8', timeout: 2000 }).trim()); if (Number.isFinite(n)) return n }
    if (process.platform === 'linux') { const kb = Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))?.[1]); if (kb) return Math.round((kb * 1024 / os.totalmem()) * 100) }
  } catch { /* fall through */ }
  return Math.round((os.freemem() / os.totalmem()) * 100)
}
const diskFreeGb = (): number => { try { const s = fs.statfsSync(os.homedir()); return Math.round((s.bavail * s.bsize / GB) * 10) / 10 } catch { return 0 } }

/** pid -> { rssMb, cpu } of each given pid's process tree. One `ps`; empty when there is none to look at. */
async function agentsOf(pids: number[]): Promise<NonNullable<HostLoad['agents']>> {
  if (!pids.length) return []
  let out = ''
  try { out = (await run('ps', ['-A', '-o', 'pid=,ppid=,pcpu=,rss='], { maxBuffer: 16 << 20, timeout: 5000 })).stdout } catch { return [] }
  const rows = out.split('\n').flatMap((l) => { const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)/.exec(l); return m ? [{ pid: +m[1]!, ppid: +m[2]!, cpu: +m[3]!, rss: +m[4]! }] : [] })
  return pids.flatMap((root) => {
    const seen = new Set<number>([root])
    let rss = 0, cpu = 0, found = false
    for (let grew = true; grew;) { grew = false; for (const r of rows) if (!seen.has(r.pid) && seen.has(r.ppid)) { seen.add(r.pid); grew = true } }
    for (const r of rows) if (seen.has(r.pid)) { found = true; rss += r.rss; cpu += r.cpu }
    return found ? [{ pid: root, rssMb: Math.round(rss / 1024), cpu: Math.round(cpu * 10) / 10 }] : []
  })
}

let last: { at: number; v: HostLoad } | undefined
/** This computer's load for the server's host-pressure notice. Read at most every 10 s (a poll can come faster); never throws. */
export async function hostLoad(pids: () => number[], now = Date.now()): Promise<HostLoad | undefined> {
  if (last && now - last.at < 10_000) return last.v
  try {
    const cores = Math.max(1, os.cpus().length)
    const v: HostLoad = { memFreePct: memFreePct(), diskFreeGb: diskFreeGb(), cpuLoad: Math.round(os.loadavg()[0]! * 100) / 100, cores, agents: await agentsOf(pids()) }
    last = { at: now, v }
    return v
  } catch { return undefined }
}
