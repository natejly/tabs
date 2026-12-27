/** Test stand-ins: the D1 binding over SQLite, the Worker on a local port, and a Google that signs what a test asks for. */
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import Database from 'better-sqlite3'
import worker, { deps, type Db, type Env, type Stmt } from './worker.js'

export { deps }

export function testDb(): Db & { raw: Database.Database } {
  const raw = new Database(':memory:')
  raw.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
  // D1 hands a BLOB back as an array of numbers.
  const out = (r: unknown): unknown => Object.fromEntries(Object.entries(r as object).map(([k, v]) => [k, Buffer.isBuffer(v) ? [...v] : v]))
  const into = (v: unknown): unknown => (v instanceof ArrayBuffer ? Buffer.from(v) : ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v)
  const exec = (sql: string, v: unknown[]) => {
    const s = raw.prepare(sql)
    if (s.reader) return { results: s.all(...v).map(out), meta: { changes: 0 } }
    return { results: [], meta: { changes: s.run(...v).changes } }
  }
  const stmt = (sql: string, v: unknown[]): Stmt & { exec(): ReturnType<typeof exec> } => ({
    exec: () => exec(sql, v),
    bind: (...next) => stmt(sql, next.map(into)),
    first: async <T>() => (exec(sql, v).results[0] ?? null) as T | null,
    all: async <T>() => ({ results: exec(sql, v).results as T[] }),
    run: async () => exec(sql, v),
  })
  return {
    raw,
    prepare: (sql) => stmt(sql, []),
    batch: async (all) => raw.transaction(() => all.map((s) => (s as ReturnType<typeof stmt>).exec()))(),
  }
}

/** The Worker on 127.0.0.1, as Cloudflare would call it. */
export async function serve(env: Env): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const headers = Object.entries(req.headers).map(([k, v]): [string, string] => [k, String(v)])
      const r = await worker.fetch(new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env)
      r.headers.forEach((v, k) => res.setHeader(k, v))
      res.writeHead(r.status)
      res.end(Buffer.from(await r.arrayBuffer()))
    } catch {
      res.destroy()
    }
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((ok) => { server.close(() => ok()); server.closeAllConnections() }),
  }
}

export interface Claims { email?: string; aud?: string; iss?: string; exp?: number; iat?: number; email_verified?: boolean }

/** A key pair that stands for Google's: put `fetch` in `deps.fetch` and the Worker trusts its tokens. */
export async function fakeGoogle(): Promise<{ fetch: typeof deps.fetch; idToken(claims?: Claims, header?: object): Promise<string> }> {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const kid = crypto.randomUUID()
  const jwks = { keys: [{ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid }] }
  const b64 = (v: object): string => Buffer.from(JSON.stringify(v)).toString('base64url')
  return {
    fetch: async () => new Response(JSON.stringify(jwks), { headers: { 'content-type': 'application/json' } }),
    idToken: async (claims = {}, header = {}) => {
      const now = Math.floor(deps.now() / 1000)
      const signed = `${b64({ alg: 'RS256', kid, typ: 'JWT', ...header })}.${b64({ iss: 'https://accounts.google.com', email_verified: true, iat: now, exp: now + 3600, ...claims })}`
      const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(signed))
      return `${signed}.${Buffer.from(sig).toString('base64url')}`
    },
  }
}
