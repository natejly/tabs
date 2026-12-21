import type { Completion, CompletionRequest } from '../../claude.js'
import { completeChat } from '../../providers/fireworks.js'
import { splitModel } from '../../providers/models.js'
import { cutAtStop } from '../../providers/wire.js'

/** Which native fill-in-the-middle wire an origin answers. `completions` is the guess for a server that matched neither probe. */
type Strategy = 'ollama' | 'llama' | 'completions' | 'chat'

const COMPLETE_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 1_000

/** Per origin, for the life of the process. Only a probe that got an answer is kept; a network error leaves no entry. */
const strategies = new Map<string, Strategy>()
/** `${origin}|${model}` -> expiry time (ms) for pairs that said "unsupported" or garbled a native call: they go straight to chat until it passes. */
const noNative = new Map<string, number>()
const NO_NATIVE_TTL_MS = 10 * 60_000
/** Statuses that mean this model or server has no such wire. 401, 408, 429 and other 5xx are transient and mark nothing. */
const UNSUPPORTED_STATUS = new Set([400, 404, 405, 422, 501])

function isNoNative(memo: string): boolean {
  const until = noNative.get(memo)
  if (until === undefined) return false
  if (until > Date.now()) return true
  noNative.delete(memo)
  return false
}

/** The server root: the base without a trailing `/v1` and slashes. */
function originOf(base: string): string {
  return base.replace(/\/+$/, '').replace(/\/v1$/, '').replace(/\/+$/, '')
}

/** `undefined` = no HTTP answer (refused, timed out) or a 5xx: the server is not reliably there. Any other status counts as an answer. */
async function probe(f: typeof fetch, url: string, key: string): Promise<Response | undefined> {
  try {
    const res = await f(url, { method: 'GET', headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return res.status >= 500 ? undefined : res
  } catch { return undefined }
}

/** Never throws. `undefined` means the server gave no usable HTTP answer (down, slow, 5xx): nothing is cached, so a later call probes again. */
async function probeStrategy(f: typeof fetch, origin: string, key: string): Promise<Strategy | undefined> {
  const hit = strategies.get(origin)
  if (hit) return hit
  let out: Strategy | undefined
  const v = await probe(f, `${origin}/api/version`, key)
  if (v?.ok) {
    const j = await v.json().catch(() => undefined) as any
    if (typeof j?.version === 'string') out = 'ollama'
  }
  const p = out ? undefined : await probe(f, `${origin}/props`, key)
  if (!out && p?.ok) out = 'llama'
  if (!out) {
    if (!v && !p) return undefined
    out = 'completions' // the server answered over HTTP but matched neither probe
  }
  strategies.set(origin, out)
  return out
}

type Native = { text: string; truncated: boolean; input: number; output: number }

/**
 * One native call. Returns `'unsupported'` when the server said it has no such wire (400, 404, 405, 422, 501) or sent an unusable 200, and
 * `undefined` for a transient failure (network error, 401, 408, 429, other 5xx); the caller falls back to chat either way, but only `'unsupported'` is remembered. Aborts and timeouts throw.
 */
async function nativeCall(f: typeof fetch, strategy: Exclude<Strategy, 'chat'>, origin: string, base: string, key: string, req: CompletionRequest, onStatus: (status: number) => void): Promise<Native | 'unsupported' | undefined> {
  const model = splitModel(req.model).id
  const stop = req.stop?.length ? { stop: req.stop } : {}
  let url: string
  let body: Record<string, unknown>
  if (strategy === 'ollama') {
    url = `${origin}/api/generate`
    body = { model, prompt: req.prompt, suffix: req.suffix, ...(req.system ? { system: req.system } : {}), stream: false, options: { num_predict: req.maxTokens, ...stop } }
  } else if (strategy === 'llama') {
    url = `${origin}/infill`
    body = { input_prefix: req.prompt, input_suffix: req.suffix, n_predict: req.maxTokens, ...stop, stream: false, cache_prompt: true }
  } else {
    url = `${base}/completions`
    body = { model, prompt: req.prompt, suffix: req.suffix, max_tokens: req.maxTokens, ...stop, stream: false }
  }
  const signal = AbortSignal.any([AbortSignal.timeout(COMPLETE_TIMEOUT_MS), ...(req.signal ? [req.signal] : [])])
  let res: Response
  try {
    res = await f(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  } catch (e) {
    if (signal.aborted) throw e
    return undefined // connection refused and the like: chat will report it
  }
  if (!res.ok) { onStatus(res.status); return UNSUPPORTED_STATUS.has(res.status) ? 'unsupported' : undefined }
  let j: any
  try { j = await res.json() } catch { if (signal.aborted) throw signal.reason; return 'unsupported' }
  const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
  if (strategy === 'ollama') {
    if (typeof j?.response !== 'string') return 'unsupported'
    return { text: j.response, truncated: j.done_reason === 'length', input: num(j.prompt_eval_count), output: num(j.eval_count) }
  }
  if (strategy === 'llama') {
    if (typeof j?.content !== 'string') return 'unsupported'
    return { text: j.content, truncated: j.stop_type === 'limit', input: num(j.tokens_evaluated), output: num(j.tokens_predicted) }
  }
  const c = j?.choices?.[0]
  if (typeof c?.text !== 'string') return 'unsupported'
  return { text: c.text, truncated: c.finish_reason === 'length', input: num(j.usage?.prompt_tokens), output: num(j.usage?.completion_tokens) }
}

/**
 * One-shot completion for local models. `base(model)` is the server base the router already holds (it throws when no local server runs).
 * With a suffix, the server is probed once per origin and the matching native fill-in-the-middle wire is used (Ollama `suffix`, llama.cpp `/infill`, or `/completions` with `suffix`); the server builds its own template, so no token is written here.
 * Any refusal or unusable reply falls back to chat completions in the same call.
 */
export function createLocalComplete(o: { key(model?: string): string | undefined; fetch?: typeof fetch; base(model?: string): string }): {
  complete(req: CompletionRequest): Promise<Completion>
  canComplete(model: string): 'fast' | 'no'
} {
  const f = o.fetch ?? fetch
  return {
    async complete(req) {
      const base = o.base(req.model).replace(/\/$/, '')
      const key = o.key(req.model) || 'local'
      const chat = () => completeChat('Local', f, base, key, req)
      if (!req.suffix) return chat() // a plain continuation gains nothing from FIM
      const origin = originOf(base)
      const memo = `${origin}|${splitModel(req.model).id}`
      if (isNoNative(memo)) return chat()
      const strategy = await probeStrategy(f, origin, key)
      if (!strategy || strategy === 'chat') return chat()
      if (req.signal?.aborted) throw req.signal.reason
      const out = await nativeCall(f, strategy, origin, base, key, req, (status) => {
        // a server with no /completions route at all is chat-only for the session
        if (strategy === 'completions' && (status === 404 || status === 405 || status === 501)) strategies.set(origin, 'chat')
      })
      if (out === 'unsupported') { noNative.set(memo, Date.now() + NO_NATIVE_TTL_MS); return chat() }
      if (!out) return chat() // transient: try native again next call
      req.onUsage?.({ input: out.input, output: out.output, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
      const cut = cutAtStop(out.text, req.stop)
      return { text: cut.text, truncated: out.truncated && !cut.stopped }
    },
    canComplete(model) {
      try { o.base(model); return 'fast' } catch { return 'no' }
    },
  }
}
