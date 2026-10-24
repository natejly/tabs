import { log } from '../../log.js';
import type { Policy } from './power.js'

export type QueueState = 'idle' | 'running' | 'paused' | 'trickle'
interface Opts { work: (limit: number) => Promise<number>; queued: () => number; power: () => Policy; onDrain?: () => void; retryMs?: number }

/** Drains store.embedPending in small batches, politely: yields between batches and obeys the power policy. */
export class IndexQueue {
  private running?: Promise<void>
  private st: QueueState = 'idle'
  private stamps: number[] = []
  private lastLog = 0
  private stopped = false
  private wake?: () => void
  constructor(private o: Opts) {}
  /** Exit the run loop promptly (no further batches, retries or waits); kick() is a no-op afterwards. */
  stop(): void { this.stopped = true; this.wake?.() }
  private sleep(ms: number): Promise<void> { return new Promise((r) => { const t = setTimeout(done, ms); function done() { clearTimeout(t); r() } this.wake = done }) }
  state(): QueueState { return this.st }
  kick(): void { if (!this.running && !this.stopped) this.running = this.run().finally(() => { this.running = undefined }) }
  /** Resolves when nothing is running (a paused queue is idle until the next kick). */
  async idle(): Promise<void> { while (this.running) await this.running }

  private async run(): Promise<void> {
    this.st = 'running'
    try {
      while (!this.stopped) {
        const pol = this.o.power()
        if (pol === 'paused') { this.st = 'paused'; return }
        if (pol === 'trickle') {
          const now = Date.now()
          this.stamps = this.stamps.filter((t) => now - t < 60_000)
          if (this.stamps.length >= 10) { this.st = 'trickle'; await this.sleep(60_000 - (now - this.stamps[0]!) + 5); continue }
          this.stamps.push(now); this.st = 'trickle'
        } else this.st = 'running'
        let n: number
        try { n = await this.o.work(16) } catch (e) {
          if (Date.now() - this.lastLog > 60_000) { this.lastLog = Date.now(); log.warn('retrieval', '[retrieval] index batch failed:', { extra: (e as Error).message }) }
          await this.sleep(this.o.retryMs ?? 5000)
          continue
        }
        if (n === 0) { this.st = 'idle'; this.o.onDrain?.(); return }
        await this.sleep(0)
      }
    } finally { if (this.st === 'running' || this.st === 'trickle') this.st = 'idle' }
  }
}
