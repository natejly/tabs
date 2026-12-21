// How the `tabs` command finds a running server and talks to it: loopback and the owner token from the data root, nothing else.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { dataRootId, resolveDataRoot } from '@boathouse/protocol/dataroot'

/** An error whose message is meant for the person at the terminal. `code` is the exit status. */
export class CliError extends Error { constructor(msg: string, readonly code = 1) { super(msg) } }

export interface Global { url?: string; dataRoot?: string; json?: boolean }
export interface Conn { url: string; token: string; dataRoot: string }

export const out = (s = ''): void => { process.stdout.write(`${s}\n`) }
export const err = (s: string): void => { process.stderr.write(`${s}\n`) }
export const printJson = (v: unknown): void => out(JSON.stringify(v, null, 2))

export const defaultUrl = (env: NodeJS.ProcessEnv = process.env): string => env.TABS_URL || env.BOATHOUSE_SERVER_URL || `http://127.0.0.1:${env.PORT || 4000}`
const isLoopback = (url: string): boolean => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname) } catch { return false } }

/** The `tabs` command's own token (cli.json), never the owner token in server.json: a Bot's shell can run this command, and its token cannot approve cards, change trust settings or mint a working pairing code. */
export function readToken(dataRoot: string): string {
  const f = join(dataRoot, 'cli.json')
  let t: unknown
  try { t = (JSON.parse(readFileSync(f, 'utf8')) as { token?: unknown }).token } catch { /* below */ }
  if (typeof t !== 'string' || t.length < 32) throw new CliError(`No command token in ${f}. Start (or restart) Tabs, or run \`tabs serve\`, once on this computer, or set BOATHOUSE_DATA_ROOT to the folder it uses.`, 3)
  return t
}

/** Strict flag parsing with the person-readable error. Values are loosely typed: each command knows its own options. */
export function flags(argv: readonly string[], config: { options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> }): { values: Record<string, any>; positionals: string[] } { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { const r = parseArgs({ args: [...argv], strict: true, allowPositionals: true, options: config.options }); return { values: r.values, positionals: r.positionals } } catch (e) { throw new CliError((e as Error).message.replace(/^.*?: /, '')) }
}

/** Where the server is and what token opens it. A token read from this computer's data root goes only to a server that says it owns that data root. */
export async function connect(g: Global, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): Promise<Conn> {
  const dataRoot = g.dataRoot ?? resolveDataRoot(env)
  const url = (g.url ?? defaultUrl(env)).replace(/\/+$/, '')
  if (env.TABS_TOKEN) return { url, token: env.TABS_TOKEN, dataRoot }
  if (!isLoopback(url)) throw new CliError(`${url} is another computer: the owner token in ${dataRoot} is not sent there. Set TABS_TOKEN to that server's owner token.`, 3)
  const token = readToken(dataRoot)
  // Prove who answers before any token leaves: only the server that owns this data root can answer a fresh challenge keyed on the token. The data-root id is public, so it proves nothing.
  const nonce = randomBytes(16).toString('hex')
  let theirs: { dataRootId?: unknown; proof?: unknown }
  try { theirs = (await (await fetcher(`${url}/health?proof=${nonce}`, { signal: AbortSignal.timeout(5000) })).json()) as typeof theirs } catch { throw new CliError(`Tabs is not running at ${url}. Open the app, or run \`tabs serve\`.`, 3) }
  const want = createHmac('sha256', token).update(`tabs-health:${new URL(url).port || '80'}:${nonce}`).digest()
  const got = typeof theirs?.proof === 'string' && /^[0-9a-f]{64}$/.test(theirs.proof) ? Buffer.from(theirs.proof, 'hex') : undefined
  if (!got || !timingSafeEqual(got, want) || theirs.dataRootId !== dataRootId(dataRoot)) throw new CliError(`The server at ${url} did not prove it is the one that uses ${dataRoot}. Nothing was sent. Pass --data-root or --url for the one you mean, and restart Tabs if it was updated just now.`, 3)
  return { url, token, dataRoot }
}

/** One JSON request. A failure is a CliError with the server's own words. */
export async function api<T = unknown>(c: Conn, method: string, path: string, body?: unknown, o: { ms?: number; fetcher?: typeof fetch } = {}): Promise<T> {
  let r: Response
  try {
    r = await (o.fetcher ?? fetch)(c.url + path, { method, headers: { authorization: `Bearer ${c.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(o.ms ?? 30_000) })
  } catch { throw new CliError(`Tabs is not answering at ${c.url}. Open the app, or run \`tabs serve\`.`, 3) }
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null
  if (r.status === 401) throw new CliError(`The server refused the owner token from ${c.dataRoot}. Is that the folder the running server uses?`, 3)
  if (!r.ok) throw new CliError(`${r.status}${j && typeof j === 'object' && 'error' in j && j.error ? `: ${String(j.error).slice(0, 300)}` : ''}`)
  return j as T
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export const bytes = (n: number): string => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)
export const ms = (n: number): string => (n < 1000 ? `${Math.round(n)} ms` : n < 90_000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n / 60_000)} min`)
/** `1h`, `30m`, `2d` or a date (2026-12-01) as an epoch ms, from `now`. */
export function sinceOf(s: string, now = Date.now()): number | undefined {
  const m = /^(\d+)([mhd])$/.exec(s)
  if (m) return now - Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd']
  const t = /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s) : NaN
  return Number.isNaN(t) ? undefined : t
}
export async function stdinText(): Promise<string> {
  if (process.stdin.isTTY) throw new CliError('Nothing on stdin: pipe the text in, or pass it as an argument.')
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8').trim()
}
