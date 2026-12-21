/**
 * The view side of MCP Apps (spec 2026-01-26): JSON-RPC from the sandboxed frame, answered by the owner-side routes.
 * Pure: the card gives it `post` and the handlers, so tests drive it without a frame.
 */
export const PROTOCOL = '2026-01-26'
const MAX_MESSAGE = 256 * 1024
const MAX_PENDING = 16
const TEARDOWN_MS = 2000
export const MIN_HEIGHT = 60
export const MAX_HEIGHT = 640

type Id = string | number
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const isId = (v: unknown): v is Id => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))

export interface HostContext {
  theme: 'light' | 'dark'
  styles: { variables: Record<string, string> }
  displayMode: 'inline'
  availableDisplayModes: ['inline']
  containerDimensions: { width: number; maxHeight: number }
  platform: 'desktop'
  locale?: string
  timeZone?: string
  toolInfo?: { tool: { name: string } }
}

export interface HostOptions {
  post(message: unknown): void
  context(): HostContext
  /** The csp and permissions the host applied, reported back to the view. */
  sandbox: { csp?: unknown; permissions?: unknown }
  version: string
  callTool(p: { name: string; arguments: Obj }): Promise<unknown>
  readResource(p: { uri: string }): Promise<unknown>
  openLink(url: string): Promise<void>
  sendMessage(text: string): Promise<void>
  updateModelContext(p: { content?: unknown[]; structuredContent?: Obj }): Promise<void>
  onSize(s: { width?: number; height?: number }): void
  onClose(): void
}

export interface Host {
  /** One message the frame posted; the caller already checked it came from this frame. */
  receive(data: unknown): void
  /** The call this view belongs to; sent once, after the view says it is initialized. */
  setToolCall(c: { input: Obj; result?: unknown }): void
  /** The call ended without a result. */
  cancel(reason: string): void
  updateContext(): void
  /** `ui/resource-teardown`: resolves when the view answers or after 2 s, then the host is disposed. */
  teardown(): Promise<void>
  dispose(): void
}

/** A result block MCP does not define makes the view's SDK reject the whole notification: pass only the defined ones. */
const BLOCK_STRINGS: Record<string, string[]> = { text: ['text'], image: ['data', 'mimeType'], audio: ['data', 'mimeType'], resource_link: ['uri', 'name'] }
const goodBlock = (b: unknown): boolean => {
  if (!isObj(b) || typeof b.type !== 'string') return false
  if (b.type === 'resource') return isObj(b.resource) && typeof b.resource.uri === 'string' && (typeof b.resource.text === 'string' || typeof b.resource.blob === 'string')
  return !!BLOCK_STRINGS[b.type]?.every((k) => typeof b[k] === 'string')
}
export const cleanResult = (r: unknown): Obj => {
  const o = isObj(r) ? r : {}
  return { content: Array.isArray(o.content) ? o.content.filter(goodBlock) : [], ...(isObj(o.structuredContent) ? { structuredContent: o.structuredContent } : {}), ...(o.isError === true ? { isError: true } : {}) }
}

const msg = (e: unknown): string => (e instanceof Error && e.message.trim() ? e.message : 'Request failed.')

export function makeHost(o: HostOptions): Host {
  let initialized = false
  let disposed = false
  let call: { input: Obj; result?: unknown } | undefined
  let sentInput = false
  let sentResult = false
  let pending = 0
  let sent: HostContext | undefined
  let n = 0
  const waiting = new Map<string, () => void>()

  const post = (m: unknown) => { if (!disposed) o.post(m) }
  const notify = (method: string, params: unknown) => post({ jsonrpc: '2.0', method, params })
  const respond = (id: Id, result: unknown) => post({ jsonrpc: '2.0', id, result })
  const fail = (id: Id, code: number, message: string) => post({ jsonrpc: '2.0', id, error: { code, message } })

  const flush = () => {
    if (!initialized || !call) return
    if (!sentInput) { sentInput = true; notify('ui/notifications/tool-input', { arguments: call.input }) }
    if (!sentResult && call.result !== undefined) { sentResult = true; notify('ui/notifications/tool-result', cleanResult(call.result)) }
  }

  const answer = (id: Id, run: () => Promise<unknown>) => {
    if (pending >= MAX_PENDING) return fail(id, -32000, 'Too many requests in flight.')
    pending++
    void run().then((r) => { pending--; respond(id, r) }, (e) => { pending--; fail(id, -32000, msg(e)) })
  }

  const request = (id: Id, method: string, p: Obj) => {
    switch (method) {
      case 'ui/initialize':
        sent = o.context()
        return respond(id, {
          protocolVersion: PROTOCOL,
          hostInfo: { name: 'Tabs', version: o.version },
          hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} }, sandbox: { ...(o.sandbox.csp ? { csp: o.sandbox.csp } : {}), ...(o.sandbox.permissions ? { permissions: o.sandbox.permissions } : {}) } },
          hostContext: sent,
        })
      case 'ping': return respond(id, {})
      case 'tools/call': {
        if (typeof p.name !== 'string' || !p.name.trim() || (p.arguments !== undefined && !isObj(p.arguments))) return fail(id, -32602, 'tools/call needs a tool name and object arguments.')
        const name = p.name, args = (p.arguments ?? {}) as Obj
        return answer(id, async () => cleanResult(await o.callTool({ name, arguments: args })))
      }
      case 'resources/read':
        if (typeof p.uri !== 'string' || !p.uri.trim()) return fail(id, -32602, 'resources/read needs a uri.')
        return answer(id, () => o.readResource({ uri: p.uri as string }))
      case 'ui/open-link': {
        let url: URL
        if (typeof p.url !== 'string' || p.url.length > 2048) return fail(id, -32602, 'Not a link.')
        try { url = new URL(p.url) } catch { return fail(id, -32602, 'Not a link.') }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail(id, -32602, 'Only http and https links can be opened.')
        if (url.username || url.password) return fail(id, -32602, 'A link with a login in it cannot be opened.')
        return answer(id, () => o.openLink(url.href).then(() => ({})))
      }
      case 'ui/message': {
        const blocks = Array.isArray(p.content) ? p.content : [p.content]
        const texts = blocks.map((b) => (isObj(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : undefined))
        const text = texts.join('\n').trim()
        if (p.role !== 'user' || !texts.length || texts.includes(undefined) || !text) return fail(id, -32602, 'Only non-empty text messages from the user role are supported.')
        return answer(id, () => o.sendMessage(text).then(() => ({})))
      }
      case 'ui/update-model-context':
        if ((p.content !== undefined && !Array.isArray(p.content)) || (p.structuredContent !== undefined && !isObj(p.structuredContent))) return fail(id, -32602, 'Model context needs content blocks or structured content.')
        return answer(id, () => o.updateModelContext({ ...(p.content ? { content: p.content as unknown[] } : {}), ...(p.structuredContent ? { structuredContent: p.structuredContent as Obj } : {}) }).then(() => ({})))
      case 'ui/request-display-mode': return respond(id, { mode: 'inline' }) // the card stays in the chat
      default: return fail(id, -32601, `Method not found: ${method}`)
    }
  }

  const notification = (method: string, p: Obj) => {
    if (method === 'ui/notifications/initialized') { if (!initialized) { initialized = true; flush(); h.updateContext() } }
    else if (method === 'ui/notifications/size-changed') {
      const width = typeof p.width === 'number' ? p.width : undefined, height = typeof p.height === 'number' ? p.height : undefined
      if (width !== undefined || height !== undefined) o.onSize({ ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) })
    } else if (method === 'ui/notifications/request-teardown') o.onClose()
    // notifications/message (logging) and anything else: ignored
  }

  const h: Host = {
    receive(data) {
      if (disposed || !isObj(data) || data.jsonrpc !== '2.0') return
      let json: string
      try { json = JSON.stringify(data) } catch { return }
      if (json.length > MAX_MESSAGE) { if (isId(data.id) && typeof data.method === 'string') fail(data.id, -32600, 'Message too large.'); return }
      if (typeof data.method !== 'string') {
        if (isId(data.id) && ('result' in data || 'error' in data)) { const w = waiting.get(String(data.id)); if (w) { waiting.delete(String(data.id)); w() } }
        return
      }
      const params = isObj(data.params) ? data.params : {}
      if (isId(data.id)) request(data.id, data.method, params)
      else notification(data.method, params)
    },
    setToolCall(c) { if (!call) { call = c; flush() } else if (call.result === undefined && c.result !== undefined) { call = { input: call.input, result: c.result }; flush() } },
    cancel(reason) { if (initialized) notify('ui/notifications/tool-cancelled', { reason }) },
    updateContext() {
      if (!initialized || !sent) return
      const next = o.context()
      const changes = Object.fromEntries((Object.keys(next) as (keyof HostContext)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(sent![k])).map((k) => [k, next[k]]))
      sent = next
      if (Object.keys(changes).length) notify('ui/notifications/host-context-changed', changes)
    },
    teardown: () => new Promise<void>((resolve) => {
      if (disposed || !initialized) { disposed = true; return resolve() }
      const id = `tabs-host-${n++}`
      const t = setTimeout(done, TEARDOWN_MS)
      function done() { clearTimeout(t); waiting.delete(id); disposed = true; resolve() }
      waiting.set(id, done)
      post({ jsonrpc: '2.0', id, method: 'ui/resource-teardown', params: {} })
    }),
    dispose() { disposed = true; for (const w of waiting.values()) w(); waiting.clear() },
  }
  return h
}

/** The theme variables MCP Apps names, from this app's tokens. */
export function styleVariables(read: (name: string) => string): Record<string, string> {
  const map: [string, string][] = [
    ['--color-background-primary', '--bg'], ['--color-background-secondary', '--surface'], ['--color-background-tertiary', '--surface-2'],
    ['--color-text-primary', '--text'], ['--color-text-secondary', '--text-2'], ['--color-text-tertiary', '--text-3'],
    ['--color-border-primary', '--border'], ['--color-border-secondary', '--border-strong'],
    ['--color-text-success', '--ok'], ['--color-text-warning', '--warn'], ['--color-text-danger', '--bad'], ['--color-text-info', '--info'],
    ['--color-ring-primary', '--info'],
  ]
  const out: Record<string, string> = {}
  for (const [k, token] of map) { const v = read(token).trim(); if (v) out[k] = v }
  return out
}
