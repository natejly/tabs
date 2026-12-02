import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { accessToken, net } from '../google/client.js'

/**
 * The few Drive v3 calls a Library backup needs, on the Google plugin's own accounts and tokens (no second auth path).
 * Only files this app made are visible to it (drive.file scope), which is all a backup touches.
 */
export const API = 'https://www.googleapis.com/drive/v3/files'
export const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
export const FOLDER = 'application/vnd.google-apps.folder'

/** Swapped by tests: no real waiting, a small multipart limit to exercise the resumable path. */
export const driveDeps = {
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  tries: 5,
  /** Drive's limit for a one-request multipart upload; bigger files go resumable. */
  multipartMax: 5 * 1024 * 1024,
}

export class DriveError extends Error {
  constructor(message: string, readonly status: number, readonly reason?: string) { super(message) }
  /** Sign-in or permission trouble, offline, or still rate-limited after every retry: later calls would fail the same way, so the run stops (and resumes next time). */
  get fatal(): boolean { return this.status === 0 || this.status === 401 || this.status === 403 || this.status === 429 }
}
const RATE = /rateLimitExceeded|userRateLimitExceeded|backendError/
const sleepFor = (attempt: number, retryAfter: string | null): number => {
  const s = Number(retryAfter)
  if (Number.isFinite(s) && s > 0) return Math.min(s, 60) * 1000
  return Math.min(1000 * 2 ** attempt, 32_000) + Math.floor(Math.random() * 500) // Google's exponential backoff with jitter
}

interface Init { method?: string; headers?: Record<string, string>; body?: Uint8Array | string }

/**
 * One call with retries: 429, 5xx, rate-limit 403s and network errors back off and retry; a 401 refreshes the token once.
 * A retried create can, rarely, leave a duplicate in Drive; the manifest only ever points at the copy the call returned.
 */
async function call(ctx: Ctx, accountId: string, url: URL | string, init: Init = {}): Promise<Response> {
  let forced = false
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(ctx, accountId, forced)
    let r: Response
    try {
      r = await net.fetch(url, { method: init.method ?? 'GET', headers: { ...init.headers, authorization: `Bearer ${token}` }, ...(init.body !== undefined ? { body: init.body as BodyInit } : {}), signal: AbortSignal.timeout(300_000) })
    } catch (e) {
      if (attempt + 1 >= driveDeps.tries) throw new DriveError(`Google Drive unreachable: ${(e as Error).message}`, 0)
      await driveDeps.sleep(sleepFor(attempt, null))
      continue
    }
    if (r.ok) return r
    if (r.status === 401 && !forced) { forced = true; continue }
    const j = (await r.json().catch(() => ({}))) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } }
    const reason = j.error?.errors?.[0]?.reason ?? j.error?.status
    const retry = r.status === 429 || r.status >= 500 || (r.status === 403 && RATE.test(reason ?? ''))
    if (retry && attempt + 1 < driveDeps.tries) { await driveDeps.sleep(sleepFor(attempt, r.headers.get('retry-after'))); continue }
    throw new DriveError(`Google Drive ${r.status}: ${(j.error?.message ?? r.statusText).slice(0, 300)}`, r.status, reason)
  }
}

const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
const json = async <T>(r: Response): Promise<T> => (await r.json()) as T
export interface DFile { id: string; name: string; parents?: string[]; trashed?: boolean; appProperties?: Record<string, string> }
const FIELDS = 'id,name,parents,trashed,appProperties'

export interface Meta { name?: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string> }

function multipart(meta: Meta, mime: string, bytes: Buffer): { body: Uint8Array; type: string } {
  const b = `tabs-${crypto.randomBytes(12).toString('hex')}`
  const body = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${b}--`),
  ])
  return { body: new Uint8Array(body), type: `multipart/related; boundary=${b}` }
}

export function drive(ctx: Ctx, accountId: string) {
  const c = (url: URL | string, init?: Init) => call(ctx, accountId, url, init)
  const url = (base: string, params: Record<string, string | undefined>) => {
    const u = new URL(base)
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v)
    return u
  }

  /** Content: one multipart request up to Drive's limit, else a resumable session sent in one PUT. */
  async function send(method: 'POST' | 'PATCH', id: string | undefined, meta: Meta, mime: string, bytes: Buffer, params: Record<string, string | undefined>): Promise<DFile> {
    const base = id ? `${UPLOAD}/${encodeURIComponent(id)}` : UPLOAD
    if (bytes.length <= driveDeps.multipartMax) {
      const m = multipart(meta, mime, bytes)
      return json<DFile>(await c(url(base, { ...params, uploadType: 'multipart', fields: FIELDS }), { method, headers: { 'content-type': m.type }, body: m.body }))
    }
    const start = await c(url(base, { ...params, uploadType: 'resumable', fields: FIELDS }), { method, headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': mime, 'x-upload-content-length': String(bytes.length) }, body: JSON.stringify(meta) })
    const loc = start.headers.get('location')
    if (!loc) throw new DriveError('Google Drive did not start the upload', start.status)
    return json<DFile>(await c(loc, { method: 'PUT', headers: { 'content-type': mime }, body: new Uint8Array(bytes) }))
  }

  return {
    /** The file, or undefined when it is gone (deleted for good). A trashed file comes back with `trashed`. */
    async get(id: string): Promise<DFile | undefined> {
      try { return await json<DFile>(await c(url(`${API}/${encodeURIComponent(id)}`, { fields: FIELDS }))) } catch (e) { if (e instanceof DriveError && e.status === 404) return undefined; throw e }
    },
    async list(query: string): Promise<DFile[]> {
      const out: DFile[] = []
      let pageToken: string | undefined
      do {
        const r = await json<{ files?: DFile[]; nextPageToken?: string }>(await c(url(API, { q: `${query} and trashed=false`, fields: `nextPageToken,files(${FIELDS})`, pageSize: '1000', spaces: 'drive', pageToken })))
        out.push(...(r.files ?? []))
        pageToken = r.nextPageToken
      } while (pageToken)
      return out
    },
    /** Files tagged with this app property (under `parent`, when given). */
    byProp(key: string, value: string, parent?: string): Promise<DFile[]> {
      return this.list(`appProperties has { key='${q(key)}' and value='${q(value)}' }${parent ? ` and '${q(parent)}' in parents` : ''}`)
    },
    children(parent: string): Promise<DFile[]> { return this.list(`'${q(parent)}' in parents`) },
    async folder(name: string, parent: string, appProperties?: Record<string, string>): Promise<DFile> {
      return json<DFile>(await c(url(API, { fields: FIELDS }), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent], ...(appProperties ? { appProperties } : {}) }) }))
    },
    create(name: string, parent: string, mime: string, bytes: Buffer, appProperties?: Record<string, string>): Promise<DFile> {
      return send('POST', undefined, { name, parents: [parent], ...(appProperties ? { appProperties } : {}) }, mime, bytes, {})
    },
    /** New content and/or a new name or folder for an existing file. */
    async update(id: string, o: { name?: string; mime?: string; bytes?: Buffer; addParent?: string; removeParents?: string[] }): Promise<DFile> {
      const params = { addParents: o.addParent, removeParents: o.removeParents?.length ? o.removeParents.join(',') : undefined }
      const meta: Meta = o.name ? { name: o.name } : {}
      if (o.bytes) return send('PATCH', id, meta, o.mime ?? 'application/octet-stream', o.bytes, params)
      return json<DFile>(await c(url(`${API}/${encodeURIComponent(id)}`, { ...params, fields: FIELDS }), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(meta) }))
    },
    async download(id: string): Promise<Buffer> {
      return Buffer.from(await (await c(url(`${API}/${encodeURIComponent(id)}`, { alt: 'media' }))).arrayBuffer())
    },
  }
}
export type Drive = ReturnType<typeof drive>
