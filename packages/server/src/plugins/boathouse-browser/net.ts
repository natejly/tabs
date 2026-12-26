import dns from 'node:dns'
import http from 'node:http'
import net from 'node:net'
import { privateDnsBlocked } from '../web/tools.js'

/** Test seam: a fixture page lives on 127.0.0.1, which the guard otherwise refuses. Never set in production code. */
export const guardOpts = { allowPrivate: process.env.BOATHOUSE_BROWSER_TEST_LOOPBACK === '1' && !!process.env.BOATHOUSE_FAKE_PROVIDER } // env: only the e2e server sets both

const PRIVATE = 'Blocked: that address is private, local or a cloud-metadata endpoint'

/** Resolve a host and refuse it when any address is private, loopback, link-local or metadata (the same `privateDnsBlocked` web_fetch uses, including the yale.edu campus-DNS allowlist). Returns the address to connect to. */
export async function resolveSafe(host: string): Promise<{ address: string; family: number }> {
  const h = host.replace(/^\[|\]$/g, '')
  const addrs = net.isIP(h) ? [{ address: h, family: net.isIP(h) }] : await dns.promises.lookup(h, { all: true })
  if (!addrs.length) throw new Error(`Could not resolve ${h}`)
  if (!guardOpts.allowPrivate && privateDnsBlocked(h, addrs)) throw new Error(PRIVATE)
  return addrs[0]!
}

/** http(s) only, no embedded credentials, public host. Throws a message the model can read. */
export async function checkUrl(url: string): Promise<URL> {
  let u: URL
  try { u = new URL(url) } catch { throw new Error('That is not a valid URL') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http(s) URLs can be opened')
  if (u.username || u.password) throw new Error('URLs with a login in them are not opened')
  await resolveSafe(u.hostname)
  return u
}

/**
 * A loopback forward proxy the Bot's Chromium is pointed at, so EVERY request (redirects, subresources, other tabs, scripts) passes the
 * same private-address guard, and the address checked is the one connected to (no DNS rebinding between check and connect).
 * ponytail: HTTPS is tunnelled, so only host:port is judged, not the path; that is all the guard needs.
 */
/** `denyAll`: refuse every request (a page that may reach nothing). */
export async function startGuardProxy(denyAll = false): Promise<{ port: number; close(): void }> {
  const socks = new Set<net.Socket>()
  const track = (s: net.Socket) => { socks.add(s); s.on('close', () => socks.delete(s)); s.on('error', () => s.destroy()) }
  const server = http.createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? '')
      if (denyAll) throw new Error('No network')
      if (u.protocol !== 'http:') throw new Error('Only http(s)')
      const a = await resolveSafe(u.hostname)
      const up = http.request({ host: a.address, port: Number(u.port || 80), method: req.method, path: u.pathname + u.search, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
      up.on('error', () => res.destroy())
      req.pipe(up)
    })().catch(() => { res.writeHead(403); res.end(PRIVATE) })
  })
  server.on('connection', track)
  server.on('connect', (req, client: net.Socket, head) => {
    void (async () => {
      const [host, port] = [req.url!.replace(/:\d+$/, ''), Number(/:(\d+)$/.exec(req.url!)?.[1] ?? 443)]
      if (denyAll) throw new Error('No network')
      const a = await resolveSafe(host)
      const up = net.connect(port, a.address, () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up) })
      track(up)
      up.on('close', () => client.destroy())
    })().catch(() => { client.end('HTTP/1.1 403 Forbidden\r\n\r\n') })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { port: (server.address() as net.AddressInfo).port, close: () => { for (const s of socks) s.destroy(); server.close() } }
}
