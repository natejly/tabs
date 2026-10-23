import { randomUUID } from 'node:crypto'

export const uid = (): string => randomUUID()
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
export class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 500, message: string) {
    super(message)
  }
}

export const STEERED = Symbol('steered')
/** Resolves with `work`'s value, or STEERED if `steer` fires first (work keeps running). */
export function untilSteered<T>(work: Promise<T>, steer?: AbortSignal): Promise<T | typeof STEERED> {
  if (!steer) return work
  if (steer.aborted) return Promise.resolve(STEERED)
  return Promise.race([work, new Promise<typeof STEERED>((r) => steer.addEventListener('abort', () => r(STEERED), { once: true }))])
}

export const MAX_OUTPUT = 100_000
/** Keep head + tail of long output. */
export function cap(s: string, max = MAX_OUTPUT): string {
  if (s.length <= max) return s
  const half = Math.floor(max / 2)
  return `${s.slice(0, half)}\n...[${s.length - max} chars truncated]...\n${s.slice(-half)}`
}
export const tailOf = (s: string, n = 2000): string => (s.length <= n ? s : s.slice(-n))

/** Streaming capture that never holds more than ~max chars (head + rolling tail). */
export class Capture {
  private head = ''
  private tail = ''
  private dropped = 0
  constructor(private max = MAX_OUTPUT) {}
  push(s: string): void {
    const half = this.max / 2
    if (this.head.length < half) {
      const take = s.slice(0, half - this.head.length)
      this.head += take
      s = s.slice(take.length)
    }
    this.tail += s
    if (this.tail.length > half) {
      this.dropped += this.tail.length - half
      this.tail = this.tail.slice(-half)
    }
  }
  /** Last chars seen, for live "outputTail". */
  recent(n = 2000): string {
    return tailOf(this.tail || this.head, n)
  }
  toString(): string {
    return this.dropped ? `${this.head}\n...[${this.dropped} chars truncated]...\n${this.tail}` : this.head + this.tail
  }
}
