import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

// The local MCP server a model CLI (claude) talks to. It has no way to run anything: a tool call is handed to `call`, which parks it
// until the agent loop (the owner of the gate, taint, budget and audit) returns a result.

export type McpPart = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
export interface McpResult { content: McpPart[]; isError?: boolean }
export interface McpTool { name: string; description: string; inputSchema: any }
export interface CallParams { name: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> }
export interface CallExtra { signal: AbortSignal; sendNotification(n: any): Promise<void> }
export interface McpHost { port: number; token: string; /** Stops new connections now; open ones get a moment to deliver their last results, then are cut. */ close(): void }

const PROGRESS_MS = 25_000
/** Idle keep-alive for the CLI's socket: longer than any think time between two tool calls. */
export const KEEPALIVE_MS = 10 * 60_000
const livePorts = new Set<number>()
/** The ports these hosts listen on right now (any plugin's session host): a preview must never be pointed at one. */
export const mcpHostPorts = (): number[] => [...livePorts]

export const mcpParts = (c: unknown): McpPart[] => {
  if (typeof c === 'string') return [{ type: 'text', text: c }]
  if (!Array.isArray(c)) return []
  return c.flatMap((b: any): McpPart[] => (b.type === 'text' ? [{ type: 'text', text: String(b.text ?? '') }] : b.type === 'image' && b.source?.type === 'base64' ? [{ type: 'image', data: b.source.data, mimeType: b.source.media_type }] : []))
}
/** A loop tool_result (plus extra blocks, e.g. a steer) as an MCP result. */
export const toMcp = (r: any, more: any[] = []): McpResult => ({ content: [...mcpParts(r.content), ...mcpParts(more)], ...(r.is_error ? { isError: true } : {}) })
export const errResult = (text: string): McpResult => ({ content: [{ type: 'text', text }], isError: true })

/** Loopback Streamable-HTTP MCP server with a random bearer token and a Host check (DNS rebinding). */
export async function startMcpHost(o: { list(): McpTool[]; call(p: CallParams, extra: CallExtra): Promise<McpResult> }): Promise<McpHost> {
  const token = randomBytes(32).toString('hex')
  const want = createHash('sha256').update(token).digest()
  type Conn = { srv: Server; transport: StreamableHTTPServerTransport }
  let cur: Conn | undefined
  /** One MCP session per client process: a new `initialize` (a restarted engine) replaces the old session, whose id then gets 404 and whose open calls are aborted. */
  const fresh = async (): Promise<Conn> => {
    const srv = new Server({ name: 'boathouse', version: '1.0.0' }, { capabilities: { tools: {} } })
    srv.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: o.list() }))
    srv.setRequestHandler(CallToolRequestSchema, async (req, extra) => (await o.call(req.params as CallParams, extra as unknown as CallExtra)) as any)
    const c: Conn = { srv, transport: new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: () => { const old = cur; cur = c; if (old) void old.srv.close().catch(() => {}) } }) }
    await srv.connect(c.transport)
    return c
  }
  let port = 0 // captured once: address() is null after close(), and a kept-alive connection can still deliver a request
  const web = http.createServer((req, res) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')
    const got = createHash('sha256').update(m?.[1] ?? '').digest()
    if (req.headers.host !== `127.0.0.1:${port}`) return void res.writeHead(403).end() // DNS rebinding
    if (!m || !timingSafeEqual(got, want)) return void res.writeHead(401).end()
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/mcp') return void res.writeHead(404).end()
    const fail = () => { if (!res.headersSent) res.writeHead(500); res.end() }
    if (req.method === 'POST' && !req.headers['mcp-session-id']) { // only an initialize may start a session; it takes over once the transport accepts it
      fresh().then(async (c) => { await c.transport.handleRequest(req, res); if (cur !== c) void c.srv.close().catch(() => {}) }).catch(fail)
    } else if (cur) cur.transport.handleRequest(req, res).catch(fail)
    else res.writeHead(404).end()
  })
  // The CLI (Bun fetch) reuses a kept-alive socket for its next tool call, often after the model has thought for a while (a nap summary
  // takes seconds). Node's default 5 s idle close races that reuse into "ECONNRESET: The socket connection was closed unexpectedly".
  // Loopback, one client, our own token: keep idle sockets for as long as a turn can think. close() still cuts them.
  web.keepAliveTimeout = KEEPALIVE_MS
  web.headersTimeout = KEEPALIVE_MS + 5_000 // must exceed keepAliveTimeout
  web.requestTimeout = KEEPALIVE_MS + 10_000 // and stay below this
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  port = (web.address() as AddressInfo).port
  livePorts.add(port)
  web.unref() // a host whose owner never closed it (a test's leftover session) must not hold the process open
  return {
    port,
    token,
    close() {
      livePorts.delete(port)
      web.close()
      const c = setTimeout(() => { web.closeAllConnections(); void cur?.srv.close().catch(() => {}) }, 300)
      c.unref()
    },
  }
}

/** Holds one MCP call open until `hold`'s `done` is called (with the loop's result) or the CLI cancels it; progress notifications keep the HTTP call alive through a long approval card. */
export function park(p: CallParams, extra: CallExtra, hold: (done: (r: McpResult) => void) => void, release?: () => void): Promise<McpResult> {
  return new Promise<McpResult>((resolve) => {
    const pt = p._meta?.progressToken
    let n = 0
    const tick = pt === undefined ? undefined : setInterval(() => void extra.sendNotification({ method: 'notifications/progress', params: { progressToken: pt, progress: ++n } }).catch(() => {}), PROGRESS_MS)
    tick?.unref()
    const done = (r: McpResult) => { clearInterval(tick); extra.signal.removeEventListener('abort', onAbort); release?.(); resolve(r) }
    const onAbort = () => done(errResult('Call cancelled'))
    extra.signal.addEventListener('abort', onAbort, { once: true })
    hold(done)
  })
}
