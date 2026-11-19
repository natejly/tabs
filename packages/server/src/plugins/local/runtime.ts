import fs from 'node:fs'
import { QUERY_PREFIX } from '../retrieval/embedder.js'
import { llamaInfo } from '../retrieval/llama.js'

/** First llama.cpp build with `-hf` and `/completion` n_probs (b11146 and b11799 are verified here). */
export const LLAMA_QUICK_MIN = 4000
export const localQuickReady = (version?: string): boolean => Number(version || 0) >= LLAMA_QUICK_MIN

/** Quick-check ids and the GGUF llama.cpp starts for them. Other runtimes see the bare id. */
export const QUICK_GGUF: Record<string, string> = {
  'local:qwen3-1.7b': 'ggml-org/Qwen3-1.7B-GGUF:Q8_0',
  'local:gemma-3-1b': 'ggml-org/gemma-3-1b-it-GGUF:Q8_0',
}
export const isQuickLocal = (id: string): boolean => id in QUICK_GGUF
/** True when llama.cpp already has this quick GGUF in its -hf cache (files are `<owner>_<repo>_<file>.gguf`), so starting it downloads nothing. */
const cachedMemo = new Map<string, { at: number; v: boolean }>()
export const resetQuickModelMemo = (): void => cachedMemo.clear()
export function quickModelCached(id: string): boolean {
  const m = cachedMemo.get(id)
  if (m && Date.now() - m.at < 5000) return m.v // readdirSync sits on the quick-check latency path
  const v = scanQuickModel(id)
  cachedMemo.set(id, { at: Date.now(), v })
  return v
}
function scanQuickModel(id: string): boolean {
  const spec = QUICK_GGUF[id]
  if (!spec) return false
  const [repo, quant] = spec.split(':') as [string, string]
  const dir = process.env.LLAMA_CACHE || (process.platform === 'darwin' ? `${process.env.HOME}/Library/Caches/llama.cpp` : `${process.env.HOME}/.cache/llama.cpp`)
  try { return fs.readdirSync(dir).some((f) => f.startsWith(repo.replace('/', '_')) && f.includes(quant) && f.endsWith('.gguf')) } catch { return false }
}

export const RUNTIME_IDS = ['ollama', 'llama', 'lmstudio', 'mlx', 'litellm', 'openai-compat'] as const
export type RuntimeId = (typeof RUNTIME_IDS)[number]
export const RUNTIME_LABEL: Record<RuntimeId, string> = {
  ollama: 'Ollama', llama: 'llama.cpp', lmstudio: 'LM Studio', mlx: 'MLX', litellm: 'LiteLLM', 'openai-compat': 'Other server',
}

export interface RuntimeRow { id: string; installed: boolean; running: boolean; version?: string; logprobs: boolean; embeddings: boolean }

const PORT: Record<Exclude<RuntimeId, 'openai-compat'>, number> = { ollama: 11434, llama: 8080, lmstudio: 1234, mlx: 8080, litellm: 4000 }
const exists = (p: string) => { try { return fs.existsSync(p) } catch { return false } }
const bin = (name: string) => ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].some((d) => exists(`${d}/${name}`))

export interface RuntimeStatus { installed: boolean; running: boolean; version?: string }
const cache = new Map<string, RuntimeStatus>()
export const cachedStatus = (id: string): RuntimeStatus => cache.get(id) ?? { installed: false, running: false }
export const setCachedStatus = (id: string, s: RuntimeStatus): void => { cache.set(id, s) }

/** Owner's pick when it can do the job, else the first running (or installed llama) runtime.
 *  Embeddings without a usable pick prefer llama.cpp: it serves the exact index model; another runtime may not have it. */
export function pickRuntime(rows: RuntimeRow[], chosen?: string, need?: 'logprobs' | 'embeddings'): string | undefined {
  const usable = (r: RuntimeRow) => {
    if (need === 'logprobs' && !r.logprobs) return false
    if (need === 'embeddings' && !r.embeddings) return false
    if (r.id === 'llama') return r.installed || r.running
    if (r.id === 'openai-compat') return r.installed || r.running
    return r.running
  }
  if (!need && chosen && chosen !== 'auto' && rows.some((r) => r.id === chosen)) return chosen
  const named = rows.find((r) => r.id === chosen)
  if (named && usable(named)) return named.id
  const llama = need === 'embeddings' ? rows.find((r) => r.id === 'llama') : undefined
  if (llama && usable(llama)) return 'llama'
  return rows.find(usable)?.id
}

/** llama-server exposes /props. An OpenAI /v1/models on the same port without that is MLX. */
export function classify8080(propsOk: boolean, modelsOk: boolean): 'llama' | 'mlx' | undefined {
  if (propsOk) return 'llama'
  if (modelsOk) return 'mlx'
  return undefined
}

const TIMEOUT = 400
async function get(url: string, f: typeof fetch): Promise<{ status: number; text: string } | undefined> {
  try {
    const res = await f(url, { signal: AbortSignal.timeout(TIMEOUT) })
    return { status: res.status, text: (await res.text().catch(() => '')).slice(0, 400) }
  } catch { return undefined }
}
const up = (r: { status: number } | undefined) => !!r && (r.status === 200 || r.status === 401)

export async function detectRuntime(id: RuntimeId, o: { fetch?: typeof fetch; endpoint?: string; installed?: boolean; version?: string } = {}): Promise<RuntimeStatus> {
  const f = o.fetch ?? fetch
  if (id === 'openai-compat') {
    const endpoint = (o.endpoint ?? '').replace(/\/$/, '')
    const installed = o.installed ?? !!endpoint
    const probe = endpoint ? await get(`${endpoint.replace(/\/v1$/, '')}/v1/models`, f) : undefined
    return { installed, running: up(probe) }
  }
  if (id === 'llama') {
    const info = o.installed === undefined ? llamaInfo() : null
    const installed = o.installed ?? !!info
    const version = o.version ?? info?.version ?? ''
    const props = await get('http://127.0.0.1:8080/props', f)
    return { installed, running: up(props), ...(version ? { version } : {}) }
  }
  if (id === 'mlx') {
    const [props, models] = await Promise.all([get('http://127.0.0.1:8080/props', f), get('http://127.0.0.1:8080/v1/models', f)])
    const kind = classify8080(up(props), up(models))
    return { installed: kind === 'mlx', running: kind === 'mlx' }
  }
  if (id === 'ollama') {
    const installed = o.installed ?? bin('ollama')
    return { installed, running: up(await get('http://127.0.0.1:11434/api/tags', f)) }
  }
  const port = PORT[id]
  const installed = o.installed ?? (id === 'lmstudio' && exists('/Applications/LM Studio.app'))
  return { installed, running: up(await get(`http://127.0.0.1:${port}/v1/models`, f)) }
}

export function baseFor(id: RuntimeId, endpoint = ''): string {
  if (id === 'openai-compat') {
    const u = endpoint.replace(/\/$/, '')
    return u ? (u.endsWith('/v1') ? u : `${u}/v1`) : ''
  }
  if (id === 'ollama') return 'http://127.0.0.1:11434/v1'
  if (id === 'lmstudio') return 'http://127.0.0.1:1234/v1'
  if (id === 'litellm') return 'http://127.0.0.1:4000/v1'
  return 'http://127.0.0.1:8080/v1'
}

const SKIP = /embed|whisper|tts|audio|rerank/i
export async function listAt(base: string, f: typeof fetch = fetch): Promise<{ id: string; label: string }[]> {
  if (!base) return []
  const origin = base.replace(/\/v1$/, '')
  const tags = origin.includes('11434') ? await get(`${origin}/api/tags`, f) : undefined
  if (tags && tags.status === 200) {
    const names = ((JSON.parse(tags.text) as { models?: { name?: string }[] }).models ?? []).map((m) => m.name ?? '').filter((n) => n && !SKIP.test(n))
    return names.map((id) => ({ id, label: id }))
  }
  const res = await get(`${base}/models`, f)
  if (!res || res.status !== 200) return []
  const data = (JSON.parse(res.text) as { data?: { id?: string }[] }).data ?? []
  return data.flatMap((m) => (m.id && !SKIP.test(m.id) ? [{ id: m.id, label: m.id }] : []))
}

async function post(base: string, path: string, body: unknown, key: string, f: typeof fetch, signal?: AbortSignal): Promise<unknown> {
  const res = await f(`${base}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${key || 'local'}`, 'content-type': 'application/json' },
    body: JSON.stringify(body), signal,
  })
  if (!res.ok) throw new Error(`local model ${res.status}`)
  return res.json()
}

export async function chatAt(base: string, o: { model: string; messages: { role: string; content: string }[]; signal?: AbortSignal }, key = 'local', f: typeof fetch = fetch): Promise<{ text: string }> {
  const j = await post(base, '/chat/completions', { model: o.model, messages: o.messages }, key, f, o.signal) as { choices?: { message?: { content?: string } }[] }
  return { text: j.choices?.[0]?.message?.content ?? '' }
}

/** OpenAI-compatible top logprobs, flattened. Empty when the server omits them. */
export function chatLogRows(j: { choices?: { logprobs?: { content?: { token?: string; logprob?: number; top_logprobs?: { token?: string; logprob?: number }[] }[] } }[] }): { token: string; logprob: number }[] {
  const rows: { token: string; logprob: number }[] = []
  for (const c of j.choices?.[0]?.logprobs?.content ?? []) {
    if (typeof c.logprob === 'number') rows.push({ token: String(c.token ?? ''), logprob: c.logprob })
    for (const t of c.top_logprobs ?? []) if (typeof t.logprob === 'number') rows.push({ token: String(t.token ?? ''), logprob: t.logprob })
  }
  return rows
}

export async function logprobsAt(base: string, model: string, prompt: string, n: number, key: string, f: typeof fetch, signal?: AbortSignal): Promise<{ token: string; logprob: number }[]> {
  const j = await post(base, '/chat/completions', {
    model, messages: [{ role: 'user', content: prompt }], max_tokens: 1, temperature: 0, logprobs: true, top_logprobs: n,
  }, key, f, signal)
  return chatLogRows(j as { choices?: { logprobs?: { content?: { token?: string; logprob?: number; top_logprobs?: { token?: string; logprob?: number }[] }[] } }[] })
}

/** llama-server `/completion` token rows. */
export async function completionRows(base: string, prompt: string, n: number, f: typeof fetch, signal?: AbortSignal): Promise<{ token: string; logprob: number }[]> {
  const res = await f(`${base}/completion`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal,
    body: JSON.stringify({ prompt, n_predict: 1, temperature: 0, n_probs: Math.max(n, 5), cache_prompt: false }),
  })
  if (!res.ok) throw new Error(`llama-server ${res.status}`)
  type P = { tok_str?: string; token?: string; logprob?: number; prob?: number }
  const j = await res.json() as { completion_probabilities?: { probs?: P[]; top_logprobs?: P[] }[] }
  // old builds answer `probs` (tok_str/prob), current ones `top_logprobs` (token/logprob)
  const first = j.completion_probabilities?.[0]
  return (first?.probs ?? first?.top_logprobs ?? []).flatMap((p) => {
    const token = String(p.tok_str ?? p.token ?? '')
    if (typeof p.logprob === 'number') return [{ token, logprob: p.logprob }]
    if (typeof p.prob === 'number' && p.prob > 0) return [{ token, logprob: Math.log(p.prob) }]
    return []
  })
}

export async function embedAt(base: string, texts: string[], o: { model?: string; kind?: 'query' | 'document'; signal?: AbortSignal } | undefined, key: string, f: typeof fetch): Promise<number[][]> {
  const input = texts.map((t) => (o?.kind === 'query' ? QUERY_PREFIX + t : t))
  const j = await post(base, '/embeddings', { model: o?.model || 'embeddinggemma', input }, key, f, o?.signal) as { data?: { embedding: number[]; index?: number }[] }
  const data = j.data ?? []
  if (data.length !== input.length) throw new Error(`embeddings returned ${data.length} for ${input.length}`)
  return [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding)
}
