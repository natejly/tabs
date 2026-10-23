import fs from 'node:fs'
import path from 'node:path'

/** Rotating JSONL of loop steps. One file, then `.1`…`.3`. ponytail: size cap, not time-based rotation. */
export class Trace {
  private file: string
  constructor(dir: string, private maxBytes = 1_000_000) {
    if (!dir || dir === ':memory:') {
      this.file = ''
      return
    }
    const logs = path.join(dir, 'logs')
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 })
    this.file = path.join(logs, 'loop.jsonl')
    fs.closeSync(fs.openSync(this.file, 'a', 0o600))
    fs.chmodSync(this.file, 0o600)
  }

  /** Never throws. */
  event(data: Record<string, unknown>): void {
    if (!this.file) return
    try {
      const line = `${JSON.stringify({ ts: Date.now(), ...data })}\n`
      const size = fs.statSync(this.file).size
      if (size > 0 && size + line.length > this.maxBytes) this.rotate()
      fs.appendFileSync(this.file, line)
    } catch (e) {
      console.warn('[trace] write failed:', e)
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
