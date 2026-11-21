/** A small client for the OpenCode v2 HTTP API (`opencode serve`; OpenAPI at /openapi.json). Basic auth, user `opencode`. */
export interface OcEvent { id?: string; type: string; data: Record<string, any>; location?: { directory?: string } }

export class OcError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'OcError' }
}

export interface OcApi {
  get<T = any>(path: string, dir?: string): Promise<T>
  post<T = any>(path: string, body?: unknown): Promise<T>
  put<T = any>(path: string, body: unknown, dir?: string): Promise<T>
  del<T = any>(path: string, dir?: string): Promise<T>
  /** The server-wide event stream; ends when the connection drops or `signal` aborts. */
  events(signal: AbortSignal): AsyncGenerator<OcEvent>
}

export function ocApi(base: string, password: string): OcApi {
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
  const loc = (p: string, dir?: string): string => (dir ? `${p}${p.includes('?') ? '&' : '?'}location[directory]=${encodeURIComponent(dir)}` : p)
  async function call<T>(method: string, path: string, body?: unknown, dir?: string): Promise<T> {
    const r = await fetch(base + loc(path, dir), { method, headers: { authorization: auth, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000) })
    const text = await r.text()
    if (!r.ok) {
      let msg = text.slice(0, 300)
      try { const j = JSON.parse(text); msg = j.message ?? j.error?.message ?? j.name ?? msg } catch { /* plain text */ }
      throw new OcError(r.status, `OpenCode ${method} ${path.split('?')[0]} failed (${r.status}): ${msg}`)
    }
    if (!text) return undefined as T
    const j = JSON.parse(text)
    return (j && typeof j === 'object' && 'data' in j ? j.data : j) as T
  }
  return {
    get: (p, dir) => call('GET', p, undefined, dir),
    post: (p, b) => call('POST', p, b ?? {}),
    put: (p, b, dir) => call('PUT', p, b, dir),
    del: (p, dir) => call('DELETE', p, undefined, dir),
    async *events(signal) {
      const r = await fetch(`${base}/api/event`, { headers: { authorization: auth }, signal })
      if (!r.ok || !r.body) throw new OcError(r.status, `OpenCode event stream failed (${r.status})`)
      const dec = new TextDecoder()
      let buf = ''
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true })
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const line = block.split('\n').find((l) => l.startsWith('data:'))
          if (!line) continue // heartbeat comment
          try { yield JSON.parse(line.slice(5).trim()) as OcEvent } catch { /* not ours */ }
        }
      }
    },
  }
}

/**
 * The providers a location can use. OpenCode loads them in the background after a location is first touched (the public one in ~2 s, the owner's own after that), so
 * the first answers are short: ask again until a provider besides the free public one shows up, or the list has held still for `settleMs`.
 */
export async function connectedProviders(api: OcApi, dir: string, o: { settleMs?: number; maxMs?: number } = {}): Promise<string[]> {
  const settle = o.settleMs ?? 4000
  const end = Date.now() + (o.maxMs ?? 20_000)
  let last = ''
  let since = Date.now()
  for (;;) {
    const ids = ((await api.get<{ id: string }[]>('/api/provider', dir).catch(() => [])) ?? []).map((p) => p.id)
    const mine = ids.filter((i) => i !== 'opencode')
    if (mine.length) return mine
    if (ids.join() !== last) { last = ids.join(); since = Date.now() }
    if (ids.length && Date.now() - since >= settle) return []
    if (Date.now() > end) return []
    await new Promise((r) => setTimeout(r, 250))
  }
}
