import fs from 'node:fs'
import path from 'node:path'
import { uid } from './util.js'

export const OUTPUT_TTL_MS = 7 * 86_400_000
const ID = /^[0-9a-f-]{36}$/
export const STORE_MAX = 5_000_000 // chars kept per spilled output

/** `taint`: the turn that stored this had read untrusted content (these sources); reading it back taints the reader. Absent on outputs stored before this existed (7-day TTL): read as clean. */
interface Meta { agentId: string; source?: string; taint?: string[]; chars: number; createdAt: number }

/** L3: spilled tool results. `outputs/<id>.txt` (0600) + `<id>.json` metadata; deleted after 7 days or when their source plugin is revoked (P6). */
export class Outputs {
  private dir: string
  private swept = 0
  constructor(dataRoot: string) {
    this.dir = path.join(dataRoot, 'outputs')
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
  }

  put(agentId: string, text: string, source?: string, taint?: string[]): { id: string; chars: number } {
    this.maybeSweep()
    const id = uid()
    const body = text.slice(0, STORE_MAX)
    const meta: Meta = { agentId, chars: body.length, createdAt: Date.now(), ...(source ? { source } : {}), ...(taint ? { taint } : {}) }
    fs.writeFileSync(path.join(this.dir, `${id}.txt`), body, { mode: 0o600 })
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(meta), { mode: 0o600 })
    return { id, chars: body.length }
  }

  /** undefined when the id is unknown, expired or belongs to another Bot. */
  read(agentId: string, id: string, offset: number, limit: number): { text: string; total: number; taint?: string[] } | undefined {
    if (!ID.test(id)) return undefined
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.json`), 'utf8')) as Meta
      if (meta.agentId !== agentId) return undefined
      const all = fs.readFileSync(path.join(this.dir, `${id}.txt`), 'utf8')
      return { text: all.slice(offset, offset + limit), total: all.length, ...(meta.taint ? { taint: meta.taint } : {}) }
    } catch {
      return undefined
    }
  }

  /** A Bot's stored outputs, oldest first (ids are random, so this order is by time). */
  list(agentId: string): { id: string; chars: number; createdAt: number; source?: string }[] {
    const out: { id: string; chars: number; createdAt: number; source?: string }[] = []
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue
      try {
        const m = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')) as Meta
        if (m.agentId === agentId) out.push({ id: f.slice(0, -5), chars: m.chars, createdAt: m.createdAt, ...(m.source ? { source: m.source } : {}) })
      } catch { /* unreadable: sweep removes it */ }
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  }

  /** Delete outputs older than the TTL. Returns how many. */
  sweep(now = Date.now(), ttl = OUTPUT_TTL_MS): number {
    this.swept = now
    return this.drop((m) => now - m.createdAt > ttl)
  }

  /** P6: delete every output tagged with this source plugin. */
  purgeSource(source: string): number {
    return this.drop((m) => m.source === source)
  }

  private maybeSweep(): void {
    if (Date.now() - this.swept > 3_600_000) this.sweep()
  }

  private drop(match: (m: Meta) => boolean): number {
    let n = 0
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue
      const id = f.slice(0, -5)
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')) as Meta
        if (!match(meta)) continue
      } catch {
        /* unreadable metadata: remove the pair */
      }
      fs.rmSync(path.join(this.dir, `${id}.txt`), { force: true })
      fs.rmSync(path.join(this.dir, f), { force: true })
      n++
    }
    return n
  }
}

/** The text the model sees for a spilled result: head, tail, and how to read the rest. */
export function spillView(text: string, id: string, spillChars: number): string {
  const head = Math.min(4000, Math.floor(spillChars / 2))
  const tail = Math.min(2000, Math.floor(spillChars / 4))
  const cut = text.length > STORE_MAX // put() stores only STORE_MAX chars
  const len = Math.min(text.length, STORE_MAX)
  return `${text.slice(0, head)}\n...\n${text.slice(-tail)}\n[full output: ${len} chars${cut ? ` (cut at ${STORE_MAX})` : ''}, id ${id}; read more with output_read {id, offset} or {id, query}]`
}
