import { execFileSync } from 'node:child_process'
import { offline } from '../../offline.js'

export type Policy = 'full' | 'trickle' | 'paused'

export interface PowerState { ac: boolean; pct?: number; locked?: boolean; lowPower?: boolean }
export function parsePower(out: string): { ac: boolean; pct?: number } {
  const pct = /(\d+)%/.exec(out)?.[1]
  return { ac: !/Battery Power/.test(out), ...(pct ? { pct: Number(pct) } : {}) }
}
/** `pmset -g` prints "lowpowermode 1" when Low Power Mode is on. */
export const parseLowPower = (out: string): boolean => /^\s*lowpowermode\s+1\b/m.test(out)
/** `ioreg -n Root -d1` lists the console user with CGSSessionScreenIsLocked = Yes while the screen is locked. */
export const parseLocked = (out: string): boolean => /"CGSSessionScreenIsLocked"\s*=\s*(Yes|1|true)/i.test(out)
const run = (cmd: string, args: string[]): string => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 3000 }) } catch { return '' } }
/** Mains vs battery, Low Power Mode and screen lock. Anything but macOS, or any failure, counts as plugged in, awake and unlocked. */
export function readPower(): PowerState {
  if (process.platform !== 'darwin' || offline()) return { ac: true }
  const batt = run('pmset', ['-g', 'batt'])
  if (!batt) return { ac: true }
  return { ...parsePower(batt), locked: parseLocked(run('ioreg', ['-n', 'Root', '-d1'])), lowPower: parseLowPower(run('pmset', ['-g'])) }
}

export class PowerWatch {
  private p: PowerState
  private cbs: ((p: PowerState) => void)[] = []
  private t?: NodeJS.Timeout
  constructor(private read = readPower, private ms = 60_000) { this.p = read() }
  /** Only the plugin's start() polls: its stopper is the only thing that stops it, so a lazily built watch must not outlive the db. */
  start(): void {
    if (this.t) return
    this.t = setInterval(() => {
      const n = this.read()
      const changed = n.ac !== this.p.ac || n.pct !== this.p.pct || n.locked !== this.p.locked || n.lowPower !== this.p.lowPower
      this.p = n
      if (changed) for (const cb of this.cbs) cb(n)
    }, this.ms)
    this.t.unref()
  }
  current() { return this.p }
  onChange(cb: (p: PowerState) => void): void { this.cbs.push(cb) }
  stop(): void { clearInterval(this.t); this.t = undefined }
  policy(queued: number, saver = false, opts?: PauseOpts): Policy { return policy(this.p, queued, saver, opts) }
}
export interface PauseOpts { performance?: boolean; pauseLocked?: boolean; pauseLowPower?: boolean }
/** Locked screen or Low Power Mode pause indexing when their switches are on; Performance then ignores battery. Else: battery under 20% pauses indexing; any battery trickles (10 batches a minute); mains runs flat out. */
export const policy = (p: PowerState, _queued = 0, saver = false, o: PauseOpts = {}): Policy =>
  (o.pauseLocked && p.locked) || (o.pauseLowPower && p.lowPower) ? 'paused' : p.ac || o.performance ? 'full' : saver ? 'paused' : p.pct !== undefined && p.pct < 20 ? 'paused' : 'trickle'
