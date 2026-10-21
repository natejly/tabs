import { Duplex } from 'node:stream'
import WebSocket from 'ws'
import type { DisplayStream } from './sandbox.js'

export interface CdpClient { send(method: string, params?: object): Promise<unknown>; close(): void }

/** A byte pipe as a Duplex that `ws` can speak a WebSocket over (no TCP port is ever opened on the host). */
export function duplexOf(p: DisplayStream): Duplex {
  const d = new Duplex({
    read() {},
    write(chunk, _enc, cb) { p.send(chunk); cb() },
    final(cb) { p.close(); cb() },
    destroy(err, cb) { p.close(); cb(err) },
  })
  p.onData((b) => d.push(b))
  p.onClose(() => d.push(null))
  // ws and http call these on net.Socket; a pipe has nothing to tune.
  return Object.assign(d, { setTimeout: () => d, setNoDelay: () => d, setKeepAlive: () => d, ref: () => d, unref: () => d })
}

/**
 * CDP over a pipe to the DevTools port. `wsPath` is the `webSocketDebuggerUrl` path from /json/version. The Host header is
 * 127.0.0.1:9222 because Chromium refuses any other.
 */
export function openCdp(pipe: DisplayStream, wsPath: string, o: { timeoutMs?: number } = {}): Promise<CdpClient> {
  const timeoutMs = o.timeoutMs ?? 30_000
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:9222${wsPath}`, { createConnection: () => duplexOf(pipe) as never, perMessageDeflate: false })
    let next = 0
    const pending = new Map<number, { ok(v: unknown): void; no(e: Error): void; t: NodeJS.Timeout }>()
    const failAll = (e: Error) => { for (const [, p] of pending) (clearTimeout(p.t), p.no(e)); pending.clear() }
    ws.on('message', (raw) => {
      let m: { id?: number; result?: unknown; error?: { message?: string } }
      try { m = JSON.parse(String(raw)) } catch { return }
      const p = m.id === undefined ? undefined : pending.get(m.id)
      if (!p) return
      pending.delete(m.id!)
      clearTimeout(p.t)
      m.error ? p.no(new Error(m.error.message ?? 'CDP error')) : p.ok(m.result)
    })
    ws.on('close', () => failAll(new Error('Browser connection closed')))
    ws.once('error', (e) => (failAll(e), reject(e)))
    ws.once('open', () =>
      resolve({
        send: (method, params = {}) =>
          new Promise((ok, no) => {
            if (ws.readyState !== WebSocket.OPEN) return no(new Error('Browser connection closed'))
            const id = ++next
            const t = setTimeout(() => (pending.delete(id), no(new Error(`${method} timed out`))), timeoutMs)
            pending.set(id, { ok, no, t })
            ws.send(JSON.stringify({ id, method, params }))
          }),
        close: () => ws.close(),
      }),
    )
  })
}
