/** An async queue the generator side reads: events are pushed from the stream, the runner pulls them as an SDK message stream. */
export class Chan<T> {
  private q: T[] = []
  private waiting: { resolve: (r: IteratorResult<T>) => void; reject: (e: unknown) => void }[] = []
  private err: { e: unknown } | undefined
  private done = false
  push(v: T): void {
    if (this.done) return
    const w = this.waiting.shift()
    if (w) w.resolve({ value: v, done: false })
    else this.q.push(v)
  }
  fail(e: unknown): void {
    if (this.done) return
    this.done = true
    const w = this.waiting.shift()
    if (w) w.reject(e)
    else this.err = { e }
    for (const x of this.waiting.splice(0)) x.resolve({ value: undefined, done: true })
  }
  close(): void {
    this.done = true
    for (const w of this.waiting.splice(0)) w.resolve({ value: undefined, done: true })
  }
  next(): Promise<IteratorResult<T>> {
    if (this.q.length) return Promise.resolve({ value: this.q.shift()!, done: false })
    if (this.err) { const { e } = this.err; this.err = undefined; return Promise.reject(e) }
    if (this.done) return Promise.resolve({ value: undefined, done: true })
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }))
  }
}
