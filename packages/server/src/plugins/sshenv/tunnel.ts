import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import { RELAY_SECRET_HEADER, relaySecret } from '../../auth.js'
import type { Target } from './hosts.js'
import { baseArgs, targetArg } from './ssh.js'
import { hostIsLoopbackAny } from '../../localHost.js'

// How a host without Tailscale reaches this server: a reverse tunnel (`ssh -R`) ends at a small relay here, and the relay adds a forwarding header to every request. The server treats a request with that header as
// remote (bearer token and pairing code required), never as the owner's own Mac, so someone on the SSH host who finds the tunnel port gets nothing a stranger on the network would not.

export const RELAY_HEADER = 'x-forwarded-for'
export const RELAY_ADDR = '10.255.255.254' // a placeholder peer address; it only has to be present and not loopback
/** What a client of the tunnel sent about who it is or where it came from: replaced, never passed on. A Tailscale identity header is trusted from a loopback socket (auth.ts tailscaleLogin), and this relay's socket is loopback. */
const IDENTITY = /^(tailscale-|x-forwarded-|x-tabs-|x-real-ip$|forwarded$|via$)/i

/** HTTP and WebSocket relay to `port` on loopback. */
export function startRelay(port: number): Promise<{ server: http.Server; port: number; close(): void }> {
  const headers = (h: http.IncomingHttpHeaders) => ({ ...Object.fromEntries(Object.entries(h).filter(([k]) => !IDENTITY.test(k))), [RELAY_HEADER]: RELAY_ADDR, [RELAY_SECRET_HEADER]: relaySecret(), host: `127.0.0.1:${port}` })
  const server = http.createServer((req, res) => {
    if (!hostIsLoopbackAny(req.headers.host)) return void res.writeHead(421).end() // DNS rebinding: a page on another name that resolves here is not a client of the tunnel
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: headers(req.headers) }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    req.pipe(up)
  })
  const socks = new Set<net.Socket>()
  server.on('connection', (s) => { socks.add(s); s.once('close', () => socks.delete(s)) })
  server.on('upgrade', (req, sock, head) => {
    if (!hostIsLoopbackAny(req.headers.host)) return void sock.destroy()
    const up = net.connect(port, '127.0.0.1', () => {
      const h = headers(req.headers)
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n')}\r\n\r\n`)
      if (head.length) up.write(head)
      up.pipe(sock); sock.pipe(up)
    })
    const end = () => { up.destroy(); sock.destroy() }
    up.on('error', end); sock.on('error', end); up.on('close', end); sock.on('close', end)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as net.AddressInfo).port, close: () => { server.close(); for (const s of socks) s.destroy() } }))
  })
}

export type TunnelState = 'connecting' | 'up' | 'down' | 'needs-auth'
export interface TunnelOpts {
  controlDir: string
  target: Target
  /** `-R <remotePort>:127.0.0.1:<localPort>` (reverse) or `-L 127.0.0.1:<localPort>:127.0.0.1:<remotePort>` (forward). */
  forward: { kind: 'R' | 'L'; remotePort: number; localPort: number }
  onState(s: TunnelState, detail?: string): void
  /** Test seam: the process to start. */
  spawnSsh?: (argv: string[]) => ChildProcess
  backoff?: { min: number; max: number }
  /** The first connection may ask for a password or host-key answer through ssh's askpass; reconnects never do (nobody is there to answer). */
  interactive?: { script: string; env: Record<string, string> }
}

/** `LocalCommand` runs once ssh is connected and authenticated: its output is how the tunnel knows it is really up (a process waiting on a password prompt is alive too). */
export const UP = 'bh-tunnel-up'
export const tunnelArgs = (o: Pick<TunnelOpts, 'controlDir' | 'target' | 'forward'>, batch = true): string[] => [
  ...baseArgs(o.controlDir, batch, false), '-o', 'ExitOnForwardFailure=yes', '-o', 'PermitLocalCommand=yes', '-o', `LocalCommand=echo ${UP}`, '-N',
  o.forward.kind === 'R' ? '-R' : '-L',
  o.forward.kind === 'R' ? `127.0.0.1:${o.forward.remotePort}:127.0.0.1:${o.forward.localPort}` : `127.0.0.1:${o.forward.localPort}:127.0.0.1:${o.forward.remotePort}`,
  ...targetArg(o.target),
]

/**
 * Keeps one tunnel up: when ssh exits (the network changed, the Mac slept, the host rebooted) it starts again after 2 s, doubling to 30 s.
 * ServerAliveInterval makes a dead connection exit instead of hanging. A host that now wants a password is reported as needs-auth and not retried in a loop.
 */
export function keepTunnel(o: TunnelOpts): { stop(): void } {
  let first = true
  let child: ChildProcess | undefined, stopped = false, delay = o.backoff?.min ?? 2000, timer: NodeJS.Timeout | undefined
  const start = () => {
    if (stopped) return
    o.onState('connecting')
    const ia = first ? o.interactive : undefined
    first = false
    const argv = tunnelArgs(o, !ia)
    const env = ia ? { ...process.env, ...ia.env, SSH_ASKPASS: ia.script, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || ':0' } : process.env
    const c = (o.spawnSsh ?? ((a) => spawn('ssh', a, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })))(argv)
    child = c
    let err = '', upAt = 0, mark: NodeJS.Timeout | undefined
    c.stderr?.on('data', (d) => { if (err.length < 4000) err += d })
    c.stdout?.on('data', (d) => {
      if (mark || !String(d).includes(UP)) return
      mark = setTimeout(() => { upAt = Date.now(); delay = o.backoff?.min ?? 2000; o.onState('up') }, 800) // a forward ssh cannot make (port taken) exits within a moment of connecting
    })
    c.on('close', () => {
      clearTimeout(mark)
      if (child !== c) return
      child = undefined
      if (stopped) return
      if (/permission denied|authentication/i.test(err)) return o.onState('needs-auth', 'The host asks for a password or key the background connection cannot give. Use an SSH key or agent.')
      o.onState('down', err.trim().split('\n').pop() || undefined)
      const wait = upAt ? o.backoff?.min ?? 2000 : delay
      delay = Math.min(delay * 2, o.backoff?.max ?? 30_000)
      timer = setTimeout(start, wait)
      timer.unref()
    })
    c.on('error', () => {})
  }
  start()
  return { stop() { stopped = true; clearTimeout(timer); const c = child; child = undefined; if (c?.pid) { try { process.kill(-c.pid) } catch { c.kill() } } } }
}
