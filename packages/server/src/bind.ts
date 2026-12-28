import { log } from './log.js';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { getRequestListener } from '@hono/node-server'
import { isTailnetBindHost, type BindStatus } from '@tabs/protocol'
import type { Ctx } from './ctx.js'
/** Long-lived/slow connections are normal here: uploads and big sendPrompt bodies must outlive Node's 300 s requestTimeout, and idle SSE/keep-alive sockets must outlast common proxy idle timeouts (60 s) so the client is not handed a half-closed socket. */
export function configureServer(s: Server): void {
  s.requestTimeout = 0
  s.keepAliveTimeout = 65_000
  s.headersTimeout = 70_000 // must exceed keepAliveTimeout
  s.on('connection', (sock) => { try { sock.setKeepAlive(true, 30_000) } catch { /* socket already gone */ } })
}
import { outsideActor } from './actor.js'

/** The only address the server listens on unless a tailnet address is added; main.ts serves on it. */
export const LOCAL_HOST = '127.0.0.1'
const KEY = 'extraBindHost'
type Row = { id: string; host?: string }
type Upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => void

// ponytail: one extra socket for the process. A second host closes the first.
let reqListener: ((req: IncomingMessage, res: ServerResponse) => void) | null = null
let onUpgrade: Upgrade | null = null
let port = 0
let extra: Server | null = null
let open = new Map<Duplex, ServerResponse | undefined>() // the connections `extra` took, with the last answer on each
let hosts = [LOCAL_HOST]
let gen = 0
const LAST_ANSWER_MS = 1000
let taken = '' // the address another program held when this one last asked for it

export function bindHosts(): string[] { return hosts.slice() }

export function readExtraBind(ctx: Ctx): string | null {
  const h = ctx.store<Row>('device_settings').get(KEY)?.host
  return h && isTailnetBindHost(h) ? h : null
}

export function writeExtraBind(ctx: Ctx, host: string | null): void {
  const s = ctx.store<Row>('device_settings')
  if (host === null) s.del(KEY)
  else s.put({ id: KEY, host })
}

export function attachBind(p: number, fetch: (request: Request, env?: unknown) => unknown, upgrade: Upgrade): void {
  port = p
  reqListener = getRequestListener(fetch as never) as (req: IncomingMessage, res: ServerResponse) => void
  onUpgrade = upgrade
}

export function closeExtra(): void {
  gen++
  extra?.close()
  extra = null
  hosts = [LOCAL_HOST]
}

/** Listen on `host` in addition to 127.0.0.1, or stop doing that. `restartRequired` when this process cannot apply it. */
export function listenExtra(host: string | null): Promise<{ restartRequired: boolean }> {
  return outsideActor(() => listen(host)) // the listener outlives the request that set it: every connection it accepts would inherit that request's device
}
/** What to tell whoever started a server on a port something else already holds. */
export const busyPortText = (port: number): string => `Port ${port} is already in use, so this server did not start. Another Tabs server (the installed app, or an earlier pnpm dev) is probably running on it; quit it, or give this one its own PORT and TABS_DATA_ROOT.`

function listen(host: string | null): Promise<{ restartRequired: boolean }> {
  if (!reqListener || !port) return Promise.resolve({ restartRequired: host !== null })
  if (host !== null && !isTailnetBindHost(host)) return Promise.resolve({ restartRequired: true })
  if (host !== null && extra && hosts.includes(host)) return Promise.resolve({ restartRequired: false }) // opening it again would only throw everyone out
  const g = ++gen
  taken = ''
  drop()
  if (host === null) return Promise.resolve({ restartRequired: false })
  return new Promise((resolve) => {
    const s = createServer(reqListener!), mine: typeof open = new Map()
    configureServer(s)
    s.on('connection', (sock) => { mine.set(sock, undefined); sock.once('close', () => mine.delete(sock)) })
    s.prependListener('request', (_q, res) => { if (res.socket) mine.set(res.socket, res) })
    if (onUpgrade) s.on('upgrade', onUpgrade)
    const fail = (err: NodeJS.ErrnoException) => {
      log.error('server', '[server] extra bind', { extra: err.message })
      s.close()
      if (g === gen && err.code === 'EADDRINUSE') taken = host
      resolve({ restartRequired: true })
    }
    s.once('error', fail)
    s.listen(port, host, () => {
      s.off('error', fail)
      s.on('error', (err) => log.error('server', '[server] extra bind', { extra: err.message }))
      if (g !== gen) { s.close(); return resolve({ restartRequired: true }) } // a later call decides
      extra = s
      open = mine
      hosts = [LOCAL_HOST, host]
      resolve({ restartRequired: false })
    })
  })
}
/** Stops listening on the added address and ends what came in there: event streams, terminals and links stay open for days otherwise. */
function drop(): void {
  const socks = open
  extra?.close()
  extra = null
  open = new Map()
  hosts = [LOCAL_HOST]
  for (const [sock, res] of socks) {
    if (res && !res.headersSent) res.setHeader('connection', 'close') // it gets its answer first: the request that turned this off may have come this way
    else sock.destroy()
  }
  if (socks.size) setTimeout(() => { for (const sock of socks.keys()) sock.destroy() }, LAST_ANSWER_MS).unref()
}

export function bindView(ctx: Ctx): BindStatus {
  const saved = readExtraBind(ctx)
  const live = bindHosts()
  const bound = live.find((h) => isTailnetBindHost(h))
  const tailnetIp = bound ?? saved ?? undefined
  const restartRequired = !!(saved && saved !== bound)
  return { hosts: live.slice(), ...(tailnetIp ? { tailnetIp } : {}), ...(restartRequired ? { restartRequired: true } : {}), ...(restartRequired && taken === saved ? { taken: true } : {}) }
}
