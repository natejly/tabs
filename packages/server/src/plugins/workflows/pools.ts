// Concurrency pools (P83), in memory. The journal keeps who holds or waits (kind `queue` entries), so a restart rebuilds this.
export interface Place { runId: string; key: string; limit: number; /** The whole-run place of a workflow's `concurrency`: it stays until the run (onEnd included) ends. */ runLevel: boolean }
export interface Queued extends Place { /** A run that held a place before a pause or failure goes ahead of those who never had one. */ front: boolean }

export class Pools {
  private holders = new Map<string, Place[]>()
  private queues = new Map<string, Queued[]>()

  names = (): string[] => [...new Set([...this.holders.keys(), ...this.queues.keys()])]
  holding = (pool: string, runId: string, key: string): boolean => !!this.holders.get(pool)?.some((h) => h.runId === runId && h.key === key)
  queued = (pool: string, runId: string, key: string): boolean => !!this.queues.get(pool)?.some((h) => h.runId === runId && h.key === key)
  /** Pools in which this run holds a place. */
  heldBy = (runId: string): string[] => [...this.holders].filter(([, l]) => l.some((h) => h.runId === runId)).map(([p]) => p)
  /** How many in the queue are ahead of this entry. */
  ahead = (pool: string, runId: string, key: string): number => Math.max(0, this.queues.get(pool)?.findIndex((q) => q.runId === runId && q.key === key) ?? 0)
  queue = (pool: string): Queued[] => this.queues.get(pool) ?? []

  /** A call goes in only while the pool holds fewer than its own limit and fewer than the smallest limit of those inside. */
  fits(pool: string, limit: number): boolean {
    const h = this.holders.get(pool) ?? []
    return h.length < limit && h.every((x) => h.length < x.limit)
  }
  /** Takes a place now when nobody waits ahead (or `front`) and it fits; otherwise queues. */
  request(pool: string, p: Place, front: boolean): 'granted' | 'queued' {
    if (this.holding(pool, p.runId, p.key)) return 'granted'
    if (this.queued(pool, p.runId, p.key)) return 'queued'
    const q = this.queues.get(pool) ?? []
    if ((front || !q.length) && this.fits(pool, p.limit)) { this.add(pool, p); return 'granted' }
    const at = front ? q.findIndex((x) => !x.front) : -1
    q.splice(at < 0 ? q.length : at, 0, { ...p, front })
    this.queues.set(pool, q)
    return 'queued'
  }
  add(pool: string, p: Place): void { this.holders.set(pool, [...(this.holders.get(pool) ?? []), p]) }
  /** Gives one place back. */
  release(pool: string, runId: string, key: string): void {
    const l = (this.holders.get(pool) ?? []).filter((h) => !(h.runId === runId && h.key === key))
    if (l.length) this.holders.set(pool, l); else this.holders.delete(pool)
  }
  /** FIFO: grants from the head of the queue while the head fits. Nobody who asked later passes it. */
  grant(pool: string): Place[] {
    const q = this.queues.get(pool) ?? [], out: Place[] = []
    while (q.length && this.fits(pool, q[0]!.limit)) { const { front: _f, ...p } = q.shift()!; this.add(pool, p); out.push(p) }
    if (!q.length) this.queues.delete(pool)
    return out
  }
  /** Takes a run out of every pool: its places and its waiting. `keepRunLevel` leaves the whole-run place. Returns what it held and waited for. */
  drop(runId: string, keepRunLevel: boolean): { held: Array<Place & { pool: string }>; waiting: Array<Place & { pool: string }> } {
    const held: Array<Place & { pool: string }> = [], waiting: Array<Place & { pool: string }> = []
    for (const [pool, l] of [...this.holders]) {
      for (const h of l) if (h.runId === runId && !(keepRunLevel && h.runLevel)) { held.push({ ...h, pool }); this.release(pool, h.runId, h.key) }
    }
    for (const [pool, q] of [...this.queues]) {
      for (const x of q) if (x.runId === runId) waiting.push({ ...x, pool })
      const rest = q.filter((x) => x.runId !== runId)
      if (rest.length) this.queues.set(pool, rest); else this.queues.delete(pool)
    }
    return { held, waiting }
  }
}
