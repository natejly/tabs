import { log } from './log.js';
import fs from 'node:fs'
import path from 'node:path'

/** Rotating JSONL of loop steps. One file, then `.1`…`.3`. ponytail: size cap, not time-based rotation. */
export class Trace {
  private file = ''
  private dir: string
  constructor(dir: string, private maxBytes = 1_000_000) {
    this.dir = !dir || dir === ':memory:' ? '' : dir
  }

  /** Create logs/ on the first write so an unused data root stays untouched. */
  private open(): boolean {
    if (this.file) return true
    if (!this.dir) return false
    try {
      const logs = path.join(this.dir, 'logs')
      fs.mkdirSync(logs, { recursive: true, mode: 0o700 })
      this.file = path.join(logs, 'loop.jsonl')
      fs.closeSync(fs.openSync(this.file, 'a', 0o600))
      fs.chmodSync(this.file, 0o600)
      return true
    } catch (e) {
      log.warn('trace', '[trace] open failed:', { extra: e })
      return false
    }
  }

  /** Never throws. */
  event(data: Record<string, unknown>): void {
    if (!this.open()) return
    try {
      const line = `${JSON.stringify({ ts: Date.now(), ...data })}\n`
      const size = fs.statSync(this.file).size
      if (size > 0 && size + line.length > this.maxBytes) this.rotate()
      fs.appendFileSync(this.file, line)
    } catch (e) {
      log.warn('trace', '[trace] write failed:', { extra: e })
    }
  }

  /** Newest `n` lines, oldest first. Includes the previous file so a just-rotated log is still readable. */
  tail(n = 200): string[] {
    if (!this.file) return []
    const read = (f: string) => {
      try {
        return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
      } catch {
        return []
      }
    }
    const prev = this.file.replace(/\.jsonl$/, '.1.jsonl')
    return [...read(prev), ...read(this.file)].slice(-Math.min(Math.max(n, 1), 2000))
  }

  private rotate(): void {
    const base = this.file.replace(/\.jsonl$/, '')
    const slot = (i: number) => (i === 0 ? this.file : `${base}.${i}.jsonl`)
    fs.rmSync(slot(3), { force: true })
    for (let i = 2; i >= 0; i--) if (fs.existsSync(slot(i))) fs.renameSync(slot(i), slot(i + 1))
    fs.closeSync(fs.openSync(this.file, 'a', 0o600))
    fs.chmodSync(this.file, 0o600)
  }
}
