// Forward a linked server's dev-server port to this computer's localhost. Off by default on the HOST: the setting `portForwarding` there gates both listing and tunnelling.
// Host side: a linked server (mesh link token, scope mesh) may list this computer's dev-server ports and open a WebSocket per TCP connection to one of them. Only ports the scanner lists, only loopback.
// Client side (owner only): `forward` listens on 127.0.0.1:<free port> and dials the peer's tunnel for every connection. Tokens travel in the bearer subprotocol, never in a URL.
import net from 'node:net'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Hono } from 'hono'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError, uid } from '../../util.js'
import { needAsked } from './alone.js'
import { isLinkRow, peerLink, peerNames, peerReach } from './mesh.js'
import { listServers } from '../boathouse-browser/servers.js'

const ID = 'boathouse-browser' // the setting lives with the browser settings; this plugin only reads it
const TUNNEL = /^\/api\/mesh\/tunnel\/(\d{1,5})$/
const MAX_PER_HOST = 64
export interface RemotePort { port: number; name: string; folder?: string }
export interface Forward { id: string; peer: string; peerName: string; remotePort: number; localPort: number }

export const hostEnabled = (ctx: Ctx): boolean => ['on', 'any'].includes(String(ctx.settings.pluginSetting(ID, 'portForwarding')))
/** `any`: a linked server may also forward a port it types, not only the ones the scanner lists. */
export const anyPort = (ctx: Ctx): boolean => ctx.settings.pluginSetting(ID, 'portForwarding') === 'any'
/** May a linked server tunnel to this port now? Listed dev servers always; any other port from 1024 up only with the `any` setting. */
export const mayTunnel = (ctx: Ctx, port: number, listed: RemotePort[] = offered(ctx)): boolean => hostEnabled(ctx) && (listed.some((p) => p.port === port) || (anyPort(ctx) && port >= 1024 && port <= 65535))
/** What this computer offers a linked server: the listed dev servers, nothing identifying beyond a name and a folder name. */
export const offered = (ctx: Ctx, scan: () => { port: number; name: string; cwd?: string }[] = () => listServers({ ownPort: ctx.cfg.port })): RemotePort[] =>
  hostEnabled(ctx) ? scan().map((s) => ({ port: s.port, name: s.name, ...(s.cwd ? { folder: s.cwd.split('/').pop() } : {}) })) : []

/** Moves bytes both ways between a TCP socket and a WebSocket; either end closing closes the other. ponytail: no backpressure (a dev server's pages are small); add pause/resume on bufferedAmount if large downloads stall. */
export function pipeSocket(sock: net.Socket, ws: WebSocket): void {
  sock.on('data', (b) => { if (ws.readyState === WebSocket.OPEN) ws.send(b, { binary: true }) })
  ws.on('message', (d) => { const b = Array.isArray(d) ? Buffer.concat(d) : Buffer.from(d as ArrayBuffer); sock.write(b) })
  const end = () => { sock.destroy(); try { ws.close() } catch { /* closing */ } }
  sock.on('close', end); sock.on('error', end); ws.on('close', end); ws.on('error', end)
}

const toWs = (u: string) => u.replace(/^http/, 'ws')
/** Dials the first address of the peer that opens a tunnel to `port` within 3 s. */
export function dialPeer(urls: string[], token: string, port: number): Promise<WebSocket> {
  const one = (u: string) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`${toWs(u)}/api/mesh/tunnel/${port}`, [`bearer.${token}`], { handshakeTimeout: 3000, perMessageDeflate: false })
    ws.once('open', () => resolve(ws)); ws.once('error', reject); ws.once('unexpected-response', (_q, r) => { r.resume(); reject(new Error(`refused ${r.statusCode}`)) })
  })
  return urls.reduce<Promise<WebSocket>>((p, u) => p.catch(() => one(u)), Promise.reject(new Error('no address')))
}

const forwards = new CtxWeakMap<Map<string, Forward & { server: net.Server; socks: Set<net.Socket> }>>()
const fwd = (ctx: Ctx) => forwards.get(ctx) ?? forwards.set(ctx, new Map()).get(ctx)!
/** Listens on a free loopback port; every connection goes through `dial` (the peer tunnel; a test passes its own). */
// Known gap (QF-C2 sec-1-06): a raw TCP loopback forwarder with no Host check, so a DNS-rebound page can reach the forwarded remote dev server. Fixing it needs an HTTP-aware forwarder.
export function listenForward(dial: () => Promise<WebSocket>): Promise<{ server: net.Server; localPort: number; socks: Set<net.Socket> }> {
  const socks = new Set<net.Socket>()
  const server = net.createServer((sock) => {
    socks.add(sock); sock.once('close', () => socks.delete(sock)); sock.pause()
    dial().then((ws) => { sock.resume(); pipeSocket(sock, ws) }, () => sock.destroy())
  })
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve({ server, localPort: (server.address() as net.AddressInfo).port, socks })) })
}
const close = (f: { server: net.Server; socks: Set<net.Socket> }) => { f.server.close(); for (const s of f.socks) s.destroy() }
export const closeForwards = (ctx: Ctx): void => { for (const f of fwd(ctx).values()) close(f); fwd(ctx).clear() }

const noScope = (c: { get(k: string): unknown }) => { const p = c.get('principal' as never) as { kind?: string; scope?: string } | undefined; return p?.kind === 'owner' && !p.scope }

export function tunnelRoutes(app: Hono, ctx: Ctx): void {
  // ---- host: a linked server asks what it may forward
  app.get('/api/mesh/ports', (c) => {
    const p = c.get('principal' as never) as { kind?: string; scope?: string; via?: string } | undefined
    if (p?.kind !== 'owner' || p.scope !== 'mesh' || !p.via || !isLinkRow(ctx, p.via)) return c.json({ error: 'Only a linked server can do that' }, 403)
    if (!hostEnabled(ctx)) return c.json({ error: 'Port forwarding is off on that computer. Turn it on in its Browser settings.' }, 403)
    return c.json({ ports: offered(ctx), any: anyPort(ctx) })
  })
  // ---- client (owner): list a peer's ports, forward one, stop forwarding
  app.get('/api/mesh/remote-ports', async (c) => {
    if (!noScope(c)) return c.json({ error: 'Only the home device can do that' }, 403)
    needAsked(ctx)
    const peers = await Promise.all(peerNames(ctx).map(async (p) => {
      const no = (error: string) => ({ ...p, ports: [] as RemotePort[], any: false, error })
      const r = await peerReach(ctx, p.id, '/api/mesh/ports')
      if (!r) return no('Could not reach that server')
      const j = (await r.res.json().catch(() => null)) as { ports?: RemotePort[]; any?: boolean; error?: string } | null
      return r.res.ok ? { ...p, ports: j?.ports ?? [], any: !!j?.any } : no(j?.error ?? `Refused (${r.res.status})`)
    }))
    return c.json({ peers, forwards: [...fwd(ctx).values()].map(({ server: _s, socks: _k, ...f }) => f) })
  })
  app.post('/api/mesh/forward', async (c) => {
    if (!noScope(c)) return c.json({ error: 'Only the home device can do that' }, 403)
    needAsked(ctx)
    const b = z.object({ peer: z.string().min(1).max(100), port: z.number().int().min(1024).max(65535) }).parse(await c.req.json())
    const link = peerLink(ctx, b.peer)
    if (!link) throw new HttpError(404, 'No such linked server')
    const have = [...fwd(ctx).values()].find((f) => f.peer === b.peer && f.remotePort === b.port)
    if (have) return c.json({ forward: { id: have.id, peer: have.peer, peerName: have.peerName, remotePort: have.remotePort, localPort: have.localPort } })
    const dial = async () => { // the address is proved again for each connection: it may have moved, or the link gone
      const at = await peerReach(ctx, b.peer, '/api/mesh/ports')
      await at?.res.body?.cancel()
      if (!at) throw new Error('that server is not reachable')
      return dialPeer([at.url], at.token, b.port)
    }
    await dial().then((ws) => ws.close(), (e) => { throw new HttpError(409, `Could not reach port ${b.port} on ${link.name}: ${(e as Error).message}`) }) // fail now, not on the first page load
    const l = await listenForward(dial)
    const f = { id: uid(), peer: b.peer, peerName: link.name, remotePort: b.port, localPort: l.localPort }
    fwd(ctx).set(f.id, { ...f, server: l.server, socks: l.socks })
    ctx.audit.log('port_forwarded', undefined, { peer: b.peer, remotePort: b.port, localPort: l.localPort })
    return c.json({ forward: f })
  })
  app.delete('/api/mesh/forward/:id', (c) => {
    if (!noScope(c)) return c.json({ error: 'Only the home device can do that' }, 403)
    const f = fwd(ctx).get(c.req.param('id'))
    if (f) { close(f); fwd(ctx).delete(f.id) }
    return c.json({ ok: true })
  })
}

/** `GET /api/mesh/tunnel/<port>` (WebSocket): a linked server's token in the bearer subprotocol; the port must be one the scanner lists right now. */
export function tunnelUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  const open = new Map<string, number>()
  return [{
    pattern: TUNNEL,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer, match: RegExpMatchArray) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim()).find((x) => x.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot), { scoped: true })(given)
      if (principal?.kind !== 'owner' || principal.scope !== 'mesh' || !principal.via || !isLinkRow(ctx, principal.via)) { ctx.audit.log('auth_failure', undefined, { scope: 'mesh', path: 'mesh/tunnel' }); return refuse(401, 'Unauthorized') }
      if (req.headers.origin) return refuse(403, 'Forbidden') // a browser page never dials this
      const port = Number(match[1]), via = principal.via
      if (ctx.settings.get().halted || !mayTunnel(ctx, port)) return refuse(403, 'Forbidden')
      if ((open.get(via) ?? 0) >= MAX_PER_HOST) return refuse(429, 'Too Many Requests')
      const sock = net.connect({ host: '127.0.0.1', port })
      sock.once('error', () => refuse(502, 'Bad Gateway'))
      sock.once('connect', () => {
        sock.removeAllListeners('error')
        actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
          open.set(via, (open.get(via) ?? 0) + 1)
          const unsub = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
          pipeSocket(sock, ws)
          ws.once('close', bindActor(() => { unsub?.(); open.set(via, Math.max(0, (open.get(via) ?? 1) - 1)) }))
        }))
      })
    },
  }]
}
