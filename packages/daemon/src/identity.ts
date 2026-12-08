import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/**
 * A process identity that survives pid reuse: the same pid with a different identity is a different process.
 * Linux: kernel boot id + starttime (field 22 of /proc/<pid>/stat, in clock ticks since boot).
 * macOS and other unix: `ps -o lstart=` (second resolution; a reuse within the same second is not realistic for a pid that had to wrap).
 * null = the process does not exist (or cannot be read): never signal it.
 */
export interface IdentityDeps {
  platform?: NodeJS.Platform
  readFile?: (path: string) => string
  /** `ps -o lstart= -p <pid>` output. Throws or returns '' when there is no such process. */
  ps?: (pid: number) => string
}

const defaultPs = (pid: number) => execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 })

/** Fields after the `(comm)` of a /proc stat line; index 0 is field 3 (state). comm may hold spaces and parens, so split after the LAST ')'. */
export function parseStat(stat: string): string[] | null {
  const i = stat.lastIndexOf(')')
  return i < 0 ? null : stat.slice(i + 1).trim().split(/\s+/)
}

export function processIdentity(pid: number, d: IdentityDeps = {}): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null
  const platform = d.platform ?? process.platform
  if (platform === 'win32') return null
  if (platform === 'linux') {
    const read = d.readFile ?? ((p: string) => readFileSync(p, 'utf8'))
    try {
      const f = parseStat(read(`/proc/${pid}/stat`))
      const start = f?.[19] // field 22
      if (!start || !/^\d+$/.test(start)) return null
      return `linux:${read('/proc/sys/kernel/random/boot_id').trim()}:${start}`
    } catch { return null }
  }
  try {
    const s = (d.ps ?? defaultPs)(pid).trim()
    return s ? `ps:${s}` : null
  } catch { return null }
}

/** Parent pid and process group from /proc (Linux only). */
export function linuxStat(pid: number, read: (p: string) => string = (p) => readFileSync(p, 'utf8')): { ppid: number; pgid: number } | null {
  try {
    const f = parseStat(read(`/proc/${pid}/stat`))
    return f ? { ppid: Number(f[1]), pgid: Number(f[2]) } : null
  } catch { return null }
}
