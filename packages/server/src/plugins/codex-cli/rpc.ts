import type { Server } from './cli.js'

/** A JSON-RPC 2.0 peer over the app-server's stdio (the wire omits the `jsonrpc` field). Requests time out; server requests are answered by `onRequest`. */
export class RpcError extends Error {
  constructor(readonly code: number, message: string) { super(message); this.name = 'RpcError' }
}
export type Notification = { method: string; params: Record<string, any> }
export type ServerRequest = { id: number | string; method: string; params: Record<string, any> }

export class Rpc {
  private next = 1
  private pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>()
  onNotification: (n: Notification) => void = () => undefined
  /** Answer a server request: resolve = its `result`, reject = a JSON-RPC error. A method nobody handles is an error answer, never silence. */
  onRequest: (r: ServerRequest) => Promise<unknown> = async (r) => { throw new RpcError(-32601, `Tabs does not handle ${r.method}`) }

  constructor(private server: Pick<Server, 'write' | 'onLine'>) {
    server.onLine((line) => {
      let m: any
      try { m = JSON.parse(line) } catch { return } // not JSON-RPC (a stray log line)
      if (m.method && m.id !== undefined) void this.serve(m)
      else if (m.method) { try { this.onNotification({ method: m.method, params: m.params ?? {} }) } catch { /* a bad handler must not kill the reader */ } }
      else if (typeof m.id === 'number') {
        const p = this.pending.get(m.id)
        if (!p) return
        this.pending.delete(m.id)
        clearTimeout(p.timer)
        if (m.error) p.reject(new RpcError(m.error.code ?? -32000, String(m.error.message ?? 'Codex request failed')))
        else p.resolve(m.result)
      }
    })
  }

  private async serve(m: { id: number | string; method: string; params?: Record<string, any> }): Promise<void> {
    try { this.server.write(JSON.stringify({ id: m.id, result: (await this.onRequest({ id: m.id, method: m.method, params: m.params ?? {} })) ?? {} })) } catch (e) {
      this.server.write(JSON.stringify({ id: m.id, error: { code: e instanceof RpcError ? e.code : -32603, message: e instanceof Error ? e.message : String(e) } }))
    }
  }

  /** `onOk` runs as the reply line is read, before any later line of the same chunk; the promise's `then` runs after them all. */
  request<T = any>(method: string, params: unknown, ms = 30_000, onOk?: () => void): Promise<T> {
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new RpcError(-32001, `Codex did not answer ${method} within ${Math.round(ms / 1000)}s`)) }, ms)
      timer.unref()
      this.pending.set(id, { resolve: onOk ? (v) => { onOk(); resolve(v) } : resolve, reject, timer })
      this.server.write(JSON.stringify({ id, method, params }))
    })
  }
  notify(method: string, params?: unknown): void { this.server.write(JSON.stringify({ method, ...(params === undefined ? {} : { params }) })) }
  /** The process is gone: nothing will answer. */
  failAll(e: Error): void { for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(e); this.pending.delete(id) } }
}

/** initialize + initialized: the handshake every connection starts with. */
export async function handshake(rpc: Rpc, version: string, experimental = false): Promise<void> {
  await rpc.request('initialize', { clientInfo: { name: 'boathouse', title: 'Tabs', version }, capabilities: { experimentalApi: experimental, requestAttestation: false } }, 20_000)
  rpc.notify('initialized')
}
