/** In-memory latency figures per model. Never written to disk, never logged with text. Reset on restart. */

const RING = 50
/** The rolling rule: after this many requests, a p50 over SLOW_MS pauses automatic requests on the model. */
export const SLOW_AFTER = 20
export const SLOW_MS = 1500

interface Row { ring: number[]; count: number; failures: number }

const pct = (xs: number[], q: number): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!
}

export class Stats {
  private rows = new Map<string, Row>()
  private row(model: string): Row {
    let r = this.rows.get(model)
    if (!r) this.rows.set(model, (r = { ring: [], count: 0, failures: 0 }))
    return r
  }
  /** One finished request (aborts are not recorded). */
  record(model: string, ms: number, ok: boolean): void {
    const r = this.row(model)
    r.count++
    if (!ok) r.failures++
    r.ring.push(ms)
    if (r.ring.length > RING) r.ring.shift()
  }
  p50(model: string): number { return pct(this.rows.get(model)?.ring ?? [], 0.5) }
  p95(model: string): number { return pct(this.rows.get(model)?.ring ?? [], 0.95) }
  count(model: string): number { return this.rows.get(model)?.count ?? 0 }
  failures(model: string): number { return this.rows.get(model)?.failures ?? 0 }
  /** Paused by the rolling rule: at least SLOW_AFTER requests and a p50 over SLOW_MS. */
  slow(model: string): boolean { return this.count(model) >= SLOW_AFTER && this.p50(model) > SLOW_MS }
  /** A "Test this model" run that answered: a fast one starts the window again, so the model leaves the slow state. A slow one is just another sample. */
  measured(model: string, ms: number, ok: boolean): void {
    if (ok && ms <= SLOW_MS) { this.rows.set(model, { ring: [ms], count: 1, failures: 0 }); return }
    this.record(model, ms, ok)
  }
  reset(model?: string): void { if (model) this.rows.delete(model); else this.rows.clear() }
}
