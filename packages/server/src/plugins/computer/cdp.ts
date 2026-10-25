import type { DisplayStream } from './sandbox.js'

export interface CdpClient { send(method: string, params?: object, sessionId?: string): Promise<unknown>; close(): void }

/**
 * CDP over the box's browser socket (see `box-cdp-broker` in the display image): NUL-terminated JSON frames, the same framing as Chromium's
 * `--remote-debugging-pipe`. No WebSocket and no TCP port: the only way in is a `docker exec` as the browser's user. The pipe is open once
 * this resolves (a connect failure surfaces on the first call).
 */
export function openCdp(pipe: DisplayStream, o: { timeoutMs?: number } = {}): Promise<CdpClient> {
  const timeoutMs = o.timeoutMs ?? 30_000
  let next = 0, buf = Buffer.alloc(0), closed = false
  const pending = new Map<number, { ok(v: unknown): void; no(e: Error): void; t: NodeJS.Timeout }>()
  const failAll = (e: Error) => { closed = true; for (const [, p] of pending) (clearTimeout(p.t), p.no(e)); pending.clear() }
  pipe.onData((b) => {
    buf = Buffer.concat([buf, b])
    for (let i; (i = buf.indexOf(0)) >= 0; ) {
      const raw = buf.subarray(0, i).toString()
      buf = buf.subarray(i + 1)
      let m: { id?: number; result?: unknown; error?: { message?: string } }
      try { m = JSON.parse(raw) } catch { continue }
      const p = m.id === undefined ? undefined : pending.get(m.id)
      if (!p) continue
      pending.delete(m.id!)
      clearTimeout(p.t)
      m.error ? p.no(new Error(m.error.message ?? 'CDP error')) : p.ok(m.result)
    }
  })
  pipe.onClose(() => failAll(new Error('Browser connection closed')))
  return Promise.resolve({
    send: (method, params = {}, sessionId?: string) =>
      new Promise((ok, no) => {
        if (closed) return no(new Error('Browser connection closed'))
        const id = ++next
        const t = setTimeout(() => (pending.delete(id), no(new Error(`${method} timed out`))), timeoutMs)
        pending.set(id, { ok, no, t })
        const msg: { id: number; method: string; params: object; sessionId?: string } = { id, method, params }
        if (sessionId) msg.sessionId = sessionId
        pipe.send(Buffer.from(`${JSON.stringify(msg)}\0`))
      }),
    close: () => { failAll(new Error('Browser connection closed')); pipe.close() },
  })
}
