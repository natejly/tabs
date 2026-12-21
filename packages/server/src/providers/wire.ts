import type { Msg, SystemBlock, ToolParam } from '../claude.js'
import type { Tokens } from '../usage.js'
import { fetchWithPolicy, type FetchPolicy } from '../util.js'
import fs from 'node:fs'
import path from 'node:path'
import { log, logRoot } from '../log.js'
import { redact } from '../redact.js'
import { capsOf, learnTextJson } from './caps.js'

/** Non-Anthropic HTTP failure; `describeApiError` turns it into the transcript message. */
export class ProviderError extends Error {
  code?: string
  requestId?: string
  /** Plan-limit reset hints, when the provider sent them. */
  resetsInSeconds?: number
  resetsAt?: number
  retryAfter?: number
  constructor(public provider: string, public status: number | undefined, message: string, o?: { code?: string; requestId?: string; resetsInSeconds?: number; resetsAt?: number; retryAfter?: number }) { super(message); this.code = o?.code; this.requestId = o?.requestId; this.resetsInSeconds = o?.resetsInSeconds; this.resetsAt = o?.resetsAt; this.retryAfter = o?.retryAfter }
}

/** The idle watchdog fired: no bytes for a while. A marked type so the retry policy can tell it from other plain Errors. */
export class StreamStall extends Error {
  /** Words of answer text that had streamed when it stalled (set by withGuards); undefined = nothing reached the caller. */
  words?: number
  constructor(idleMs: number) { super(`stream stalled: no data for ${Math.round(idleMs / 1000)}s`); this.name = 'StreamStall' }
}
/** No real event (content/tool/reasoning) within the cap, though keepalives may have flowed. A StreamStall so every retry/failover path treats it the same. */
export class TtftTimeout extends StreamStall {
  constructor(public capMs: number) { super(capMs); this.message = `no first token after ${Math.round(capMs / 1000)}s`; this.name = 'TtftTimeout' }
}
/** The slowest legit reasoning start seen was 176s, so 180s leaves a thin margin; raise BOATHOUSE_TTFT_MS if real starts get cut. */
export const ttftCapMs = (): number => Number(process.env.BOATHOUSE_TTFT_MS) || 180_000
// Handshake/keepalive/rate-limit/heartbeat events that arrive before the model has produced anything.
const NOT_REAL = /^(ping|keepalive|heartbeat|rate_limits|codex\.rate_limits|response\.(created|queued|in_progress|metadata))$|keep-?alive/i
/** A chat-completions chunk (kind 'data') whose delta carries nothing but a role: the model has not produced anything yet. Unparseable or choice-less data counts as real. */
function emptyChatDelta(data: string): boolean {
  try {
    const d = JSON.parse(data)?.choices?.[0]?.delta
    return !!d && typeof d === 'object' && Object.entries(d).every(([k, v]) => k === 'role' || !v || (Array.isArray(v) && !v.length))
  } catch { return false }
}

const CAPTURE_RING = 256 * 1024
const CAPTURE_KEEP = 20
const CAPTURE_HEADERS = ['content-type', 'x-request-id', 'request-id', 'server', 'cf-ray'] // allowlist: never auth/cookie headers
/** Debug capture of a stalled/ttft-timed-out stream: raw chunks (keepalives and comments included), redacted as one text so a secret split across chunks is still caught. Returns the file name, or undefined (no data root, or any failure: it must never change the error thrown). */
function writeCapture(c: { ring: string; truncated: boolean; chunks: { ms: number; bytes: number }[]; res: Response; meta: Record<string, unknown> }): string | undefined {
  try {
    const root = logRoot()
    if (!root) return undefined
    const dir = path.join(root, 'stream-captures')
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    let raw = c.ring.slice(-CAPTURE_RING)
    if (c.truncated || raw.length < c.ring.length) raw = raw.slice(raw.indexOf('\n') + 1) // the cut line is partial
    const headers: Record<string, string> = {}
    for (const h of CAPTURE_HEADERS) { const v = c.res.headers?.get(h); if (v) headers[h] = v }
    const name = `${new Date().toISOString().replace(/:/g, '-')}-${String(c.meta.provider).replace(/[^\w.-]/g, '')}.json`
    const file = path.join(dir, name)
    fs.writeFileSync(file, JSON.stringify({ ...c.meta, status: c.res.status, headers, chunks: c.chunks, raw: redact(raw) }), { mode: 0o600 })
    fs.chmodSync(file, 0o600)
    for (const old of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().slice(0, -CAPTURE_KEEP)) fs.rmSync(path.join(dir, old), { force: true })
    return name
  } catch { return undefined }
}

export const requestIdOf = (res: Response): string | undefined => res.headers?.get('x-request-id') ?? res.headers?.get('request-id') ?? undefined
/** A mid-stream `error` event (OpenAI Responses / chat-completions shapes) as a ProviderError; the raw event is the message when it carries none. */
export function streamError(provider: string, d: any, res: Response): ProviderError {
  const e = d?.error && typeof d.error === 'object' ? d.error : d
  const code = [e?.code, d?.code, e?.type].find((x) => typeof x === 'string')
  const msg = [e?.message, d?.message, d?.error].find((x) => typeof x === 'string') ?? `${provider} stream error ${JSON.stringify(d).slice(0, 300)}`
  const num = (x: unknown) => (typeof x === 'number' ? x : undefined)
  return new ProviderError(provider, undefined, msg, { code, requestId: requestIdOf(res), resetsInSeconds: num(e?.resets_in_seconds), resetsAt: num(e?.resets_at) })
}

export interface Caps {
  promptCache: boolean; toolSearch: boolean; contextEditing: boolean
  serverWebSearch: boolean; thinkingSummary: boolean; strictTools: boolean; images: boolean
  /** Reads PDFs natively as `document` blocks (Anthropic only). */
  documents: boolean
}

export const IMAGE_NOTE = "(image omitted: this model can't read images. Tell the owner you could not see it, and do not guess what it showed.)"
export const sysText = (s: SystemBlock[]): string => s.map((b) => b.text).join('\n\n')

/**
 * Anthropic-shaped history, flattened to neutral parts. Explicit drop list: thinking, server_tool_use, *_tool_result of server tools,
 * tool_search, compaction (and cache_control / citations, which are never copied). Anything not whitelisted is dropped.
 */
export type Part =
  | { k: 'text'; text: string }
  | { k: 'image'; mediaType: string; data: string }
  | { k: 'call'; id: string; name: string; args: string }
  | { k: 'result'; id: string; text: string; images: { mediaType: string; data: string }[] }

const img = (b: any, images: boolean): Part => (images ? { k: 'image', mediaType: b.source?.media_type ?? 'image/png', data: b.source?.data ?? '' } : { k: 'text', text: IMAGE_NOTE })

/** `images`: the model reads images at all. `resultImages`: images inside tool results reach it too (capsOf.imageResults); needs `images`. */
export function parts(m: Msg, images: boolean, resultImages = images): Part[] {
  const ri = images && resultImages
  if (typeof m.content === 'string') return [{ k: 'text', text: m.content }]
  const out: Part[] = []
  for (const b of m.content as any[]) {
    if (b.type === 'text') out.push({ k: 'text', text: b.text })
    else if (b.type === 'image' && b.source?.type === 'base64') out.push(img(b, images))
    else if (b.type === 'tool_use') out.push({ k: 'call', id: b.id, name: b.name, args: JSON.stringify(b.input ?? {}) })
    else if (b.type === 'tool_result') {
      const c = typeof b.content === 'string' || b.content == null ? [{ type: 'text', text: b.content ?? '' }] : (b.content as any[])
      const text = c.flatMap((x) => (x.type === 'text' ? [x.text] : x.type === 'image' && !ri ? [IMAGE_NOTE] : [])).join('\n')
      out.push({
        k: 'result', id: b.tool_use_id, text: b.is_error ? `Error: ${text}` : text,
        images: ri ? c.filter((x) => x.type === 'image' && x.source?.type === 'base64').map((x) => ({ mediaType: x.source.media_type, data: x.source.data })) : [],
      })
    }
  }
  return out
}

/** Client function tools only (no `strict`, `defer_loading` or `cache_control`); server tools and tool search are returned by name in `server`. */
export function fnTools(tools: ToolParam[]): { fns: { name: string; description: string; parameters: unknown }[]; server: { type: string; name: string }[] } {
  const fns: { name: string; description: string; parameters: unknown }[] = []
  const server: { type: string; name: string }[] = []
  for (const t of tools as any[]) {
    if (t.input_schema) fns.push({ name: t.name, description: t.description ?? '', parameters: t.input_schema })
    else server.push({ type: String(t.type ?? ''), name: String(t.name ?? '') })
  }
  return { fns, server }
}

/** Input key that carries tool-call arguments that were not valid JSON; the loop answers the call with a resend request instead of running it with `{}`. */
export const INVALID_ARGS = '__invalid_args'

export const safeJson = (s: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s || '{}')
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch { /* falls through */ }
  return { [INVALID_ARGS]: s.slice(0, 2000) }
}

export const zeroTokens = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 })

/** The BetaMessage usage block `tokensOf` reads. `input` must already exclude cached tokens. */
export const usageOf = (input: number, output: number, cached: number, webSearches = 0, cacheWrite = 0) => ({
  input_tokens: input, output_tokens: output, cache_read_input_tokens: cached, cache_creation_input_tokens: cacheWrite,
  server_tool_use: { web_search_requests: webSearches, web_fetch_requests: 0 },
})

/** SSE events as {event, data} (data joined, no `[DONE]` filtering). Throws StreamStall when no chunk arrives for `idleMs`, TtftTimeout when no real event arrives within `ttftMs` of the call (`t0`).
 *  `tag` (provider/model/source) makes it log one line at the end with timing and event-type counts (names only, never content). */
export async function* sse(res: Response, idleMs = 90_000, tag?: { provider: string; model?: string; source?: string; t0?: number; ttftMs?: number }): AsyncGenerator<{ event: string; data: string }> {
  const dec = new TextDecoder()
  let buf = ''
  const t0 = tag?.t0 ?? Date.now()
  const cap = tag?.ttftMs ?? ttftCapMs()
  let ttft: number | undefined
  const counts: Record<string, number> = {}
  // capture buffers only when tagged; the ring is trimmed lazily (at 2x) to stay cheap
  let ring = ''
  let truncated = false
  const chunks: { ms: number; bytes: number }[] = []
  let capture: string | undefined
  const take = function* (final: boolean) {
    for (;;) {
      const i = buf.search(/\r?\n\r?\n/)
      if (i < 0 && !(final && buf.trim())) return
      const raw = i < 0 ? buf : buf.slice(0, i)
      buf = i < 0 ? '' : buf.slice(i).replace(/^\r?\n\r?\n/, '')
      let event = ''
      const data: string[] = []
      for (const line of raw.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
      if (data.length) {
        const joined = data.join('\n')
        const kind = event || /"type"\s*:\s*"([\w.-]+)"/.exec(joined.slice(0, 200))?.[1] || 'data'
        if (kind in counts || Object.keys(counts).length < 24) counts[kind] = (counts[kind] ?? 0) + 1
        if (ttft === undefined && joined.trim() && !NOT_REAL.test(kind) && !(kind === 'data' && emptyChatDelta(joined))) ttft = Date.now() - t0
        yield { event, data: joined }
      }
    }
  }
  const reader = res.body!.getReader() // not the async iterator: its return() queues behind a pending read, so a silent stream would never be cancelled
  let outcome = 'ok'
  // one timer for the whole wait for a first real event; keepalives never reset it
  let ttftT: ReturnType<typeof setTimeout> | undefined
  const noToken = new Promise<never>((_, rej) => { ttftT = setTimeout(() => rej(new TtftTimeout(cap)), Math.max(0, cap - (Date.now() - t0))) })
  noToken.catch(() => {})
  try {
    for (;;) {
      let t: ReturnType<typeof setTimeout> | undefined
      const stall = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new StreamStall(idleMs)), idleMs) })
      const r = await Promise.race(ttft === undefined ? [reader.read(), stall, noToken] : [reader.read(), stall]).finally(() => clearTimeout(t))
      if (r.done) break
      const text = dec.decode(r.value, { stream: true })
      if (tag) {
        ring += text
        if (ring.length > 2 * CAPTURE_RING) { ring = ring.slice(-CAPTURE_RING); truncated = true }
        if (chunks.push({ ms: Date.now() - t0, bytes: r.value.byteLength }) > 4000) chunks.shift()
      }
      buf += text
      yield* take(false)
      if (ttft !== undefined) clearTimeout(ttftT)
    }
  } catch (e) {
    outcome = e instanceof TtftTimeout ? 'ttft_timeout' : e instanceof StreamStall ? 'stall' : (e as Error)?.name === 'AbortError' ? 'aborted' : 'error'
    if (tag && (outcome === 'stall' || outcome === 'ttft_timeout'))
      capture = writeCapture({ ring, truncated, chunks, res, meta: { provider: tag.provider, model: tag.model, source: tag.source, outcome, capMs: cap, ttftMs: ttft, totalMs: Date.now() - t0, events: counts } })
    throw e
  } finally {
    clearTimeout(ttftT)
    void reader.cancel().catch(() => {}) // closes the connection on stall/timeout/early exit; a no-op once drained
    if (tag) log.info('stream', 'model stream timing', { provider: tag.provider, model: tag.model, source: tag.source, ttftMs: ttft, totalMs: Date.now() - t0, outcome, events: counts, ...(capture ? { capture } : {}) })
  }
  buf += dec.decode()
  yield* take(true)
}

/**
 * For model-turn calls: withGuards owns retries (max 5 requests), so the fetch layer must not multiply them. Embeddings/decisions keep the default fetch retries.
 * Headers may be late (a local model loading or reading a long prompt), so the wait is the first-token cap, and a timeout is a TtftTimeout: the guard retries it once, then tries the fallback model.
 */
export const GUARDED: FetchPolicy = { retries: 0, get timeoutMs() { return ttftCapMs() }, timeoutError: (ms) => new TtftTimeout(ms) }

/** Cuts `text` at the first occurrence of any stop string (the stop itself is dropped); for APIs with no stop field. */
export function cutAtStop(text: string, stop?: string[]): { text: string; stopped: boolean } {
  let at = -1
  for (const s of stop ?? []) {
    if (!s) continue
    const i = text.indexOf(s)
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  return at < 0 ? { text, stopped: false } : { text: text.slice(0, at), stopped: true }
}

/** POST JSON; a non-2xx answer becomes a ProviderError with the provider's own message. */
export async function postJson(provider: string, f: typeof fetch, url: string, key: string, body: unknown, signal?: AbortSignal, policy?: FetchPolicy): Promise<Response> {
  // retried on 429/5xx/network error before any body is read: the model has not started streaming, so a repeat is safe
  const res = await fetchWithPolicy(f, url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal }, policy)
  if (!res.ok) throw await failure(provider, res)
  return res
}
export async function failure(provider: string, res: Response): Promise<ProviderError> {
  const t = await res.text().catch(() => '')
  let msg = /^\s*[<{[]/.test(t) ? '' : t.slice(0, 300) // HTML/JSON blobs never reach the transcript
  let code: unknown
  let rs: unknown
  let ra: unknown
  try { const j = JSON.parse(t); msg = j.error?.message ?? j.error ?? j.message ?? msg; code = j.error?.code ?? j.error?.type; rs = j.error?.resets_in_seconds; ra = j.error?.resets_at } catch { /* plain text */ }
  const hdr = Number(res.headers?.get('retry-after'))
  return new ProviderError(provider, res.status, typeof msg === 'string' ? msg : JSON.stringify(msg), {
    code: typeof code === 'string' ? code : undefined, requestId: requestIdOf(res),
    resetsInSeconds: typeof rs === 'number' ? rs : undefined, resetsAt: typeof ra === 'number' ? ra : undefined, retryAfter: Number.isFinite(hdr) && res.headers?.get('retry-after') ? hdr : undefined,
  })
}

/** Every top-level JSON object in free text, in order (a reply may wrap one in prose or a code fence). */
export function* jsonObjects(text: string): Generator<unknown> {
  for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i + 1)) {
    let depth = 0, inStr = false, esc = false
    for (let j = i; j < text.length; j++) {
      const c = text[j]!
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
      if (c === '"') inStr = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        try { const v: unknown = JSON.parse(text.slice(i, j + 1)); if (v && typeof v === 'object' && !Array.isArray(v)) yield v } catch { /* not this one: try the next `{` */ }
        break
      }
    }
  }
}
export const firstJson = (text: string): unknown => jsonObjects(text).next().value
/** A review answer: the reply when it is exactly one JSON object (a code fence aside), else the last object in it (a quoted example earlier in the text, or text an attacker put in the prompt, must not win). */
export function reviewJson(text: string): unknown {
  const bare = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { const v: unknown = JSON.parse(bare); if (v && typeof v === 'object' && !Array.isArray(v)) return v } catch { /* prose around it */ }
  let last: unknown
  for (const v of jsonObjects(text)) last = v
  return last
}

/** The prompt tail for a host or model that cannot be held to a schema. */
export const textSchemaPrompt = (user: string, schema: unknown): string => `${user}\n\nAnswer with one JSON object that matches this JSON schema, and nothing else:\n${JSON.stringify(schema)}`
/** A 400 that blames the schema parameter (hosts word it differently), as opposed to a bad key or an overlong prompt. */
const SCHEMA_REFUSED = /response_format|json_schema|schema/i
/**
 * `review()` for the HTTP wires. `ask(structured, user)` posts one request and returns the reply text.
 * Structured when the model's caps say so; text JSON (schema in the prompt, `reviewJson` to parse) otherwise. A structured request that
 * a 400 blames on the schema is retried once as text, and the model is remembered as text-only for this process (never stored).
 */
export async function reviewViaWire(provider: string, req: { model: string; user: string; schema: unknown }, ask: (structured: boolean, user: string) => Promise<string>): Promise<unknown> {
  if (capsOf(req.model).structuredOutput) {
    try { return JSON.parse(await ask(true, req.user)) } catch (e) {
      if (!(e instanceof ProviderError && e.status === 400 && SCHEMA_REFUSED.test(e.message))) throw e
      learnTextJson(req.model)
    }
  }
  const out = reviewJson(await ask(false, textSchemaPrompt(req.user, req.schema)))
  if (out === undefined) throw new ProviderError(provider, undefined, `${provider} did not answer with JSON.`, { code: 'no_json' })
  return out
}
