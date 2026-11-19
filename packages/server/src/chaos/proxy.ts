import { createServer, Socket, type Server } from 'node:net'

/** TCP proxy in front of a server port, to break the network on demand without touching the server. */
export class ChaosProxy {
  port = 0
  /** Connections accepted so far (any mode except refused). */
  accepted = 0
  private srv?: Server
  private socks = new Set<Socket>()
  private pairs = new Set<[Socket, Socket]>()
  private mode: 'ok' | 'blackhole' | 'refuse' = 'ok'
  constructor(private target: number) {}

  get url(): string { return `http://127.0.0.1:${this.port}` }

  async start(): Promise<this> {
    this.srv = createServer((c) => {
      if (this.mode === 'refuse') return void c.destroy()
      this.accepted++
      this.socks.add(c)
      c.on('close', () => this.socks.delete(c)); c.on('error', () => c.destroy())
      if (this.mode === 'blackhole') return void c.pause() // accepted, never answered
      const up = new Socket().connect(this.target, '127.0.0.1')
      const pair: [Socket, Socket] = [c, up]
      this.pairs.add(pair); this.socks.add(up)
      up.on('close', () => { this.socks.delete(up); this.pairs.delete(pair); c.destroy() })
      up.on('error', () => up.destroy())
      c.on('close', () => up.destroy())
      c.pipe(up); up.pipe(c)
    })
    await new Promise<void>((r) => this.srv!.listen(this.port, '127.0.0.1', r))
    this.port = (this.srv.address() as { port: number }).port
    return this
  }

  /** Destroy every live connection (a Wi-Fi drop); new ones still connect. */
  drop(): void { for (const s of this.socks) s.destroy(); this.socks.clear(); this.pairs.clear() }

  /** On: live connections stop carrying bytes and new ones are accepted but never answered (dead network, TCP stays open). Off: back to normal; stalled sockets are destroyed. */
  blackhole(on: boolean): void {
    this.mode = on ? 'blackhole' : 'ok'
    if (!on) return this.drop()
    for (const [c, up] of this.pairs) { c.unpipe(up); up.unpipe(c); up.pause() } // the client sees silence; the server's writes just back up
  }

  /** On: new connections are closed at once (server unreachable) and live ones are dropped. */
  refuse(on: boolean): void { this.mode = on ? 'refuse' : 'ok'; if (on) this.drop() }

  async stop(): Promise<void> { this.drop(); await new Promise<void>((r) => (this.srv ? this.srv.close(() => r()) : r())) }
}
