import { execFileSync } from 'node:child_process'
import os from 'node:os'

let cached: { at: number; v: number } | undefined

function probe(): number {
  const fixed = Number(process.env.BOATHOUSE_CODE_MEM_LEVEL) // e2e: a shared, busy machine reads 0% and the start gate would refuse
  if (process.env.BOATHOUSE_CODE_MEM_LEVEL && Number.isFinite(fixed)) return fixed
  if (cached && Date.now() - cached.at < 10_000) return cached.v
  let v = (os.freemem() / os.totalmem()) * 100
  if (process.platform === 'darwin') {
    try {
      const n = Number(execFileSync('sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8', timeout: 2000 }).trim())
      if (Number.isFinite(n)) v = n
    } catch { /* fall back to freemem */ }
  }
  cached = { at: Date.now(), v }
  return v
}

/** Test seam. ponytail: one probe, one threshold; a pressure-event subscription if the 15 s tick is too slow */
export const mem = { level: probe }
/** Percent of memory the OS considers available, 0..100. */
export const memoryLevel = (): number => mem.level()
