import type { Msg, SystemBlock, ToolParam } from '../claude.js'
import type { Tokens } from '../usage.js'
import { fetchWithPolicy, type FetchPolicy } from '../util.js'
import { log } from '../log.js'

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
  constructor(idleMs: number) { super(`stream stalled: no data for ${Math.round(idleMs / 1000)}s`); this.name = 'StreamStall' }
}
/** No real event (content/tool/reasoning) within the cap, though keepalives may have flowed. A StreamStall so every retry/failover path treats it the same. */
export class TtftTimeout extends StreamStall {
  constructor(public capMs: number) { super(capMs); this.message = `no first token after ${Math.round(capMs / 1000)}s`; this.name = 'TtftTimeout' }
}
/** Well above the slowest legit reasoning start seen (176s). */
export const ttftCapMs = (): number => Number(process.env.BOATHOUSE_TTFT_MS) || 300_000
// Handshake/keepalive events that arrive before the model has produced anything.
const NOT_REAL = /^(ping|keepalive|response\.(created|queued|in_progress))$|keep-?alive/i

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

export const IMAGE_NOTE = "(image omitted: this model can't read images)"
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

export function parts(m: Msg, images: boolean): Part[] {
  if (typeof m.content === 'string') return [{ k: 'text', text: m.content }]
  const out: Part[] = []
  for (const b of m.content as any[]) {
    if (b.type === 'text') out.push({ k: 'text', text: b.text })
    else if (b.type === 'image' && b.source?.type === 'base64') out.push(img(b, images))
    else if (b.type === 'tool_use') out.push({ k: 'call', id: b.id, name: b.name, args: JSON.stringify(b.input ?? {}) })
    else if (b.type === 'tool_result') {
      const c = typeof b.content === 'string' || b.content == null ? [{ type: 'text', text: b.content ?? '' }] : (b.content as any[])
      const text = c.flatMap((x) => (x.type === 'text' ? [x.text] : x.type === 'image' && !images ? [IMAGE_NOTE] : [])).join('\n')
      out.push({
        k: 'result', id: b.tool_use_id, text: b.is_error ? `Error: ${text}` : text,
        images: images ? c.filter((x) => x.type === 'image' && x.source?.type === 'base64').map((x) => ({ mediaType: x.source.media_type, data: x.source.data })) : [],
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
export const usageOf = (input: number, output: number, cached: number, webSearches = 0) => ({
  input_tokens: input, output_tokens: output, cache_read_input_tokens: cached, cache_creation_input_tokens: 0,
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
        if (ttft === undefined && joined.trim() && !NOT_REAL.test(kind)) ttft = Date.now() - t0
        yield { event, data: joined }
      }
    }
  }
  const it = (res.body as unknown as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
  let outcome = 'ok'
  // one timer for the whole wait for a first real event; keepalives never reset it
  let ttftT: ReturnType<typeof setTimeout> | undefined
  const noToken = new Promise<never>((_, rej) => { ttftT = setTimeout(() => rej(new TtftTimeout(cap)), Math.max(0, cap - (Date.now() - t0))) })
  noToken.catch(() => {})
  try {
    for (;;) {
      let t: ReturnType<typeof setTimeout> | undefined
      const stall = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new StreamStall(idleMs)), idleMs) })
      const r = await Promise.race(ttft === undefined ? [it.next(), stall, noToken] : [it.next(), stall]).finally(() => clearTimeout(t))
      if (r.done) break
      buf += dec.decode(r.value, { stream: true })
      yield* take(false)
      if (ttft !== undefined) clearTimeout(ttftT)
    }
  } catch (e) {
    outcome = e instanceof TtftTimeout ? 'ttft_timeout' : e instanceof StreamStall ? 'stall' : (e as Error)?.name === 'AbortError' ? 'aborted' : 'error'
    void it.return?.() // cancels the body, closing the connection
    throw e
  } finally {
    clearTimeout(ttftT)
    if (tag) log.info('stream', 'model stream timing', { provider: tag.provider, model: tag.model, source: tag.source, ttftMs: ttft, totalMs: Date.now() - t0, outcome, events: counts })
  }
  buf += dec.decode()
  yield* take(true)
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
