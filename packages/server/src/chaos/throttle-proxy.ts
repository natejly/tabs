import { createServer, Socket, type Server } from 'node:net'

/**
 * TCP proxy that paces every connection to `bytesPerSec` in EACH direction (paced writes on a 20 ms tick) and counts the bytes it carries.
 * `up` = client -> server (a daemon's submits), `down` = server -> client (a daemon's poll answers). `drop()` destroys every live socket.
 */
export class ThrottleProxy {
  port = 0
  up = 0
  down = 0
  private srv?: Server
  private socks = new Set<Socket>()
  private timers = new Set<ReturnType<typeof setInterval>>()
  constructor(private target: number, private bytesPerSec: number) {}
  get url(): string { return `http://127.0.0.1:${this.port}` }

  private pace(from: Socket, to: Socket, count: (n: number) => void) {
    let buf: Buffer[] = []
    const per = Math.max(1, Math.floor(this.bytesPerSec / 50))
    const t = setInterval(() => {
      let budget = per
      while (budget > 0 && buf.length && !to.destroyed) {
        const head = buf[0]!
        const part = head.length > budget ? head.subarray(0, budget) : head
        buf[0] = head.subarray(part.length)
        if (!buf[0]!.length) buf.shift()
        budget -= part.length
        count(part.length)
        to.write(part)
      }
      if (!buf.length && from.isPaused() && !from.destroyed) from.resume()
    }, 20)
    this.timers.add(t)
    const stop = () => { clearInterval(t); this.timers.delete(t); buf = [] }
    from.on('close', stop); to.on('close', stop)
    from.on('data', (d) => { buf.push(d); if (buf.reduce((n, b) => n + b.length, 0) > per * 5) from.pause() }) // backpressure: the sender is held to the pace too
  }

  async start(): Promise<this> {
    this.srv = createServer((c) => {
      const up = new Socket().connect(this.target, '127.0.0.1')
      this.socks.add(c); this.socks.add(up)
      for (const s of [c, up]) { s.on('error', () => s.destroy()); s.on('close', () => { this.socks.delete(s); (s === c ? up : c).destroy() }) }
      this.pace(c, up, (n) => { this.up += n })
      this.pace(up, c, (n) => { this.down += n })
    })
    await new Promise<void>((r) => this.srv!.listen(0, '127.0.0.1', r))
    this.port = (this.srv.address() as { port: number }).port
    return this
  }
  drop(): void { for (const s of [...this.socks]) s.destroy() }
  async stop(): Promise<void> { this.drop(); for (const t of this.timers) clearInterval(t); await new Promise<void>((r) => (this.srv ? this.srv.close(() => r()) : r())) }
}
