import { execFileSync } from 'node:child_process'
import { offline } from '../../offline.js'

export type Policy = 'full' | 'trickle' | 'paused'

export function parsePower(out: string): { ac: boolean; pct?: number } {
  const pct = /(\d+)%/.exec(out)?.[1]
  return { ac: !/Battery Power/.test(out), ...(pct ? { pct: Number(pct) } : {}) }
}
/** Mains vs battery. Anything but macOS, or any failure, counts as plugged in. */
export function readPower(): { ac: boolean; pct?: number } {
  if (process.platform !== 'darwin' || offline()) return { ac: true }
  try { return parsePower(execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8', timeout: 3000 })) } catch { return { ac: true } }
}

export class PowerWatch {
  private p: { ac: boolean; pct?: number }
  private cbs: ((p: { ac: boolean; pct?: number }) => void)[] = []
  private t?: NodeJS.Timeout
  constructor(private read = readPower, private ms = 60_000) { this.p = read() }
  /** Only the plugin's start() polls: its stopper is the only thing that stops it, so a lazily built watch must not outlive the db. */
  start(): void {
    if (this.t) return
    this.t = setInterval(() => {
      const n = this.read()
      const changed = n.ac !== this.p.ac || n.pct !== this.p.pct
      this.p = n
      if (changed) for (const cb of this.cbs) cb(n)
    }, this.ms)
    this.t.unref()
  }
  current() { return this.p }
  onChange(cb: (p: { ac: boolean; pct?: number }) => void): void { this.cbs.push(cb) }
  stop(): void { clearInterval(this.t); this.t = undefined }
  policy(queued: number, saver = false): Policy { return policy(this.p, queued, saver) }
}
/** Battery under 20% pauses indexing; any battery trickles (10 batches a minute); mains runs flat out. */
export const policy = (p: { ac: boolean; pct?: number }, _queued = 0, saver = false): Policy => (p.ac ? 'full' : saver ? 'paused' : p.pct !== undefined && p.pct < 20 ? 'paused' : 'trickle')
