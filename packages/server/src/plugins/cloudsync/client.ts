import crypto from 'node:crypto'
import { errMsg, fetchWithPolicy, HttpError } from '../../util.js'
import type { Kdf } from '../backup/crypto.js'

/** The Worker's client (docs/cloud-sync.md, packages/cloud). Swapped by tests. */
export const net = { fetch: (input: string | URL, init?: RequestInit): Promise<Response> => globalThis.fetch(input, init) }

export const PART = 1024 * 1024
export const SIGNED_OUT = 'This computer is signed out of Tabs Cloud: connect again.'

export interface Account { api: number; bytes: number; max: number; devices: { id: string; name: string; created: number; seen: number }[]; key?: { kdf: Kdf; check: string } }
export interface Item { key: string; seq: number; upload: string; parts: number; size: number; at: number; device: string; gone: boolean; head: string }

/** `status` is what the Worker said; `status` of the HttpError is what our own API answers with. A Worker's 401 must not read as a sign-out of the app. */
export class CloudError extends HttpError {
  constructor(readonly upstream: number, message: string) { super(upstream === 0 || upstream >= 500 && upstream !== 507 ? 503 : upstream === 507 ? 507 : upstream === 413 ? 413 : upstream === 404 ? 404 : 409, message) }
}

const LOOPBACK = (h: string): boolean => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost')

/** The address as it is used: https (plain http only to this computer), no login, no path. */
export function cloudUrl(raw: string): string {
  let u: URL
  try { u = new URL(raw.trim().includes('://') ? raw.trim() : `https://${raw.trim()}`) } catch { throw new HttpError(400, 'That is not a web address') }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK(u.hostname))) throw new HttpError(400, 'The Tabs Cloud address must start with https://')
  if (u.username || u.password) throw new HttpError(400, 'Leave sign-in details out of the address')
  return u.origin
}

export function client(url: string, token?: string) {
  const call = async (method: string, path: string, body?: string | Buffer, retry = method !== 'POST', timeoutMs = 60_000): Promise<Response> => {
    let r: Response
    try {
      r = await fetchWithPolicy((u, i) => net.fetch(u as string | URL, i), url + path, {
        method, redirect: 'manual', // a redirect could carry the token or an ID token elsewhere
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(typeof body === 'string' ? { 'content-type': 'application/json' } : body ? { 'content-type': 'application/octet-stream' } : {}) },
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : new Uint8Array(body) }),
      }, { retry, timeoutMs })
    } catch (e) { throw new CloudError(0, `Could not reach your Tabs Cloud at ${url} (${errMsg(e).slice(0, 150)})`) }
    if (r.ok) return r
    if (r.status >= 300 && r.status < 400 || r.type === 'opaqueredirect') throw new CloudError(502, `${url} sent Tabs somewhere else, so nothing was done. Check the address.`)
    const said = ((await r.json().catch(() => ({}))) as { error?: unknown }).error
    if (r.status === 401 && token) throw new CloudError(401, SIGNED_OUT)
    throw new CloudError(r.status, typeof said === 'string' ? said.slice(0, 300) : `Your Tabs Cloud answered with an error (${r.status})`)
  }
  const jsonOf = async <T>(method: string, path: string, body?: unknown, retry?: boolean, timeoutMs?: number): Promise<T> => {
    const r = await call(method, path, body === undefined ? undefined : JSON.stringify(body), retry, timeoutMs)
    try { return (await r.json()) as T } catch { throw new CloudError(502, `${url} did not answer like a Tabs Cloud. Check the address.`) }
  }
  const item = (space: string, key: string) => `/v1/items/${encodeURIComponent(space)}/${encodeURIComponent(key)}`

  /** Every change after `since`, oldest first. */
  const list = async (space: string, since = 0): Promise<Item[]> => {
    const out: Item[] = []
    for (;;) {
      const p = await jsonOf<{ items: Item[]; more: boolean }>('GET', `/v1/items?space=${space}&since=${since}`)
      if (!Array.isArray(p.items)) throw new CloudError(502, `${url} did not answer like a Tabs Cloud. Check the address.`)
      out.push(...p.items)
      const last = p.items[p.items.length - 1]?.seq
      if (!p.more || last === undefined || !(last > since)) return out
      since = last
    }
  }
  const parts = async (i: Pick<Item, 'upload' | 'parts'>): Promise<Buffer> => {
    if (!(i.parts >= 1 && i.parts <= 1000)) throw new CloudError(404, 'That version is gone')
    const got: Buffer[] = []
    for (let n = 0; n < i.parts; n++) {
      const b = Buffer.from(await (await call('GET', `/v1/parts/${encodeURIComponent(i.upload)}/${n}`)).arrayBuffer())
      if (b.length > PART) throw new CloudError(502, 'Your Tabs Cloud sent more than it should')
      got.push(b)
    }
    return Buffer.concat(got)
  }

  return {
    async hello(): Promise<void> {
      const r = await jsonOf<{ tabsCloud?: unknown }>('GET', '/')
      if (r.tabsCloud !== 1) throw new CloudError(502, `${url} is not a Tabs Cloud this version understands`)
    },
    signin: (idToken: string, device: { id: string; name: string }) => jsonOf<Account & { token: string }>('POST', '/v1/signin', { idToken, device }),
    me: () => jsonOf<Account>('GET', '/v1/me', undefined, false, 10_000), // the page waits on it
    putKey: (kdf: Kdf, check: string) => jsonOf<{ key: { kdf: Kdf; check: string } }>('PUT', '/v1/key', { kdf, check }),
    removeDevice: (id: string) => jsonOf<Account>('DELETE', `/v1/devices/${encodeURIComponent(id)}`),
    erase: () => jsonOf<{ ok: boolean }>('DELETE', '/v1/everything'),
    list,
    async put(space: string, key: string, data: Buffer, o: { head?: string; ifSeq?: number } = {}): Promise<number> {
      const upload = crypto.randomBytes(16).toString('hex')
      const n = Math.max(1, Math.ceil(data.length / PART))
      for (let i = 0; i < n; i++) await call('PUT', `/v1/parts/${upload}/${i}`, data.subarray(i * PART, (i + 1) * PART))
      return (await jsonOf<{ seq: number }>('POST', item(space, key), { upload, parts: n, ...o })).seq
    },
    /** `i` is the version listed earlier; if it was replaced meanwhile, the list is read again once. */
    async get(space: string, key: string, i: Pick<Item, 'upload' | 'parts'>): Promise<Buffer> {
      try { return await parts(i) } catch (e) {
        if (!(e instanceof CloudError && e.upstream === 404)) throw e
        const now = (await list(space)).find((x) => x.key === key && !x.gone)
        if (!now) throw new CloudError(404, 'That is no longer in Tabs Cloud')
        return parts(now)
      }
    },
    remove: (space: string, key: string, forget = false) => jsonOf<{ ok: boolean }>('DELETE', `${item(space, key)}${forget ? '?forget=1' : ''}`),
  }
}
export type Cloud = ReturnType<typeof client>
