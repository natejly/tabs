import fs from 'node:fs'
import { QUERY_PREFIX } from '../retrieval/embedder.js'
import { llamaInfo } from '../retrieval/llama.js'

/** First llama.cpp build with `-hf` and `/completion` n_probs (b11146 and b11799 are verified here). */
export const LLAMA_QUICK_MIN = 4000
export const localQuickReady = (version?: string): boolean => Number(version || 0) >= LLAMA_QUICK_MIN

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
/** Like get, but the whole body and a timeout that suits a model list (get keeps 400 chars for status probes, which cuts a JSON list mid-way). */
async function getJson(url: string, f: typeof fetch): Promise<{ status: number; text: string } | undefined> {
  try {
    const res = await f(url, { signal: AbortSignal.timeout(3000) })
    return { status: res.status, text: await res.text().catch(() => '') }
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
const positive = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) && n >= 1000 ? Math.round(n) : undefined)
/** What an OpenAI-compatible /models row says about its window: llama.cpp meta.n_ctx (the loaded window, before the trained one), vLLM max_model_len, LM Studio max_context_length, OpenRouter-style context_length, llama.cpp meta.n_ctx_train. */
const reported = (m: Record<string, unknown>): number | undefined =>
  positive((m.meta as Record<string, unknown> | undefined)?.n_ctx) ?? positive(m.max_model_len) ?? positive(m.max_context_length) ?? positive(m.context_length) ?? positive(m.context_window) ?? positive((m.meta as Record<string, unknown> | undefined)?.n_ctx_train)
/**
 * Ollama /api/show: the context actually loaded (`num_ctx` in the parameters text, Ollama's own default is far below the model's maximum),
 * else the architecture's `<arch>.context_length`. The window the server will really use is what context management needs.
 */
async function ollamaShow(origin: string, name: string, f: typeof fetch): Promise<Listed> {
  try {
    const res = await f(`${origin}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(3000) })
    if (!res.ok) return {}
    const j = (await res.json()) as { parameters?: string; model_info?: Record<string, unknown>; capabilities?: unknown }
    const set = /^\s*num_ctx\s+(\d+)/m.exec(j.parameters ?? '')?.[1]
    const key = Object.keys(j.model_info ?? {}).find((k) => k.endsWith('.context_length'))
    const contextWindow = set ? positive(Number(set)) : key ? positive(j.model_info![key]) : undefined
    return { ...(contextWindow ? { contextWindow } : {}), ...abilities({ capabilities: j.capabilities }) }
  } catch { return {} }
}
interface Listed { contextWindow?: number; vision?: boolean; tools?: boolean }
const strings = (a: unknown): string[] | undefined => (Array.isArray(a) && a.length ? a.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase()) : undefined)
/**
 * What a model-list row says about images and tool calls. Hosts differ and which key each one sends is unverified for any host not run here,
 * so every shape is optional and an odd one adds nothing: OpenRouter `architecture.input_modalities` / `supported_parameters`, a `modalities` array
 * or `{ input: [...] }`, LM Studio and Ollama `capabilities` (array of names, or `{ vision, tool_use }`).
 */
export function abilities(m: Record<string, unknown>): Pick<Listed, 'vision' | 'tools'> {
  let vision: boolean | undefined, tools: boolean | undefined
  const mods = m.modalities as { input?: unknown } | unknown[] | undefined
  const input = strings((m.architecture as { input_modalities?: unknown } | undefined)?.input_modalities) ?? strings(Array.isArray(mods) ? mods : mods?.input)
  if (input) vision = input.includes('image')
  const caps = m.capabilities
  const names = strings(caps)
  if (names) { vision = names.includes('vision'); tools = names.includes('tools') || names.includes('tool_use') }
  else if (caps && typeof caps === 'object' && !Array.isArray(caps)) {
    const c = caps as Record<string, unknown>
    if (typeof c.vision === 'boolean') vision = c.vision
    const t = typeof c.tool_use === 'boolean' ? c.tool_use : c.tools
    if (typeof t === 'boolean') tools = t
  }
  const sp = strings(m.supported_parameters)
  if (sp) tools = sp.includes('tools')
  return { ...(vision !== undefined ? { vision } : {}), ...(tools !== undefined ? { tools } : {}) }
}
/** llama-server names its model by file path: show the file name without the folder, `.gguf` and the `-00001-of-0000N` shard suffix. */
export const niceLabel = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1).replace(/\.gguf$/i, '').replace(/-0*1-of-\d+$/, '') : id)
export async function listAt(base: string, f: typeof fetch = fetch): Promise<({ id: string; label: string } & Listed)[]> {
  if (!base) return []
  const origin = base.replace(/\/v1$/, '')
  const tags = origin.includes('11434') ? await getJson(`${origin}/api/tags`, f) : undefined
  if (tags && tags.status === 200) {
    const names = ((JSON.parse(tags.text) as { models?: { name?: string }[] }).models ?? []).map((m) => m.name ?? '').filter((n) => n && !SKIP.test(n))
    return Promise.all(names.map(async (id) => ({ id, label: id, ...(await ollamaShow(origin, id, f)) })))
  }
  const res = await getJson(`${base}/models`, f)
  if (!res || res.status !== 200) return []
  const data = (JSON.parse(res.text) as { data?: ({ id?: string } & Record<string, unknown>)[] }).data ?? []
  return data.flatMap((m) => { if (!m.id || SKIP.test(m.id)) return []; const contextWindow = reported(m); return [{ id: m.id, label: niceLabel(m.id), ...(contextWindow ? { contextWindow } : {}), ...abilities(m) }] })
}

async function post(base: string, path: string, body: unknown, key: string, f: typeof fetch, signal?: AbortSignal): Promise<unknown> {
  const res = await f(`${base}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${key || 'local'}`, 'content-type': 'application/json' },
    body: JSON.stringify(body), signal,
  })
  if (!res.ok) throw new Error(res.status === 404 ? `local model 404: the server has no model ${JSON.stringify((body as { model?: string }).model ?? '')} for ${path}; pull or load it` : `local model ${res.status}`)
  return res.json()
}

export async function chatAt(base: string, o: { model: string; messages: { role: string; content: string }[]; signal?: AbortSignal }, key = 'local', f: typeof fetch = fetch): Promise<{ text: string }> {
  const j = await post(base, '/chat/completions', { model: o.model, messages: o.messages }, key, f, o.signal) as { choices?: { message?: { content?: string } }[] }
  return { text: j.choices?.[0]?.message?.content ?? '' }
}

export async function embedAt(base: string, texts: string[], o: { model?: string; kind?: 'query' | 'document'; signal?: AbortSignal } | undefined, key: string, f: typeof fetch): Promise<number[][]> {
  const input = texts.map((t) => (o?.kind === 'query' ? QUERY_PREFIX + t : t))
  const j = await post(base, '/embeddings', { model: o?.model || 'embeddinggemma', input }, key, f, o?.signal) as { data?: { embedding: number[]; index?: number }[] }
  const data = j.data ?? []
  if (data.length !== input.length) throw new Error(`embeddings returned ${data.length} for ${input.length}`)
  return [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding)
}

/** Servers probed on every picker read, in order after the owner's pick. LiteLLM is left out: its port is the tabs server's own. */
export const AUTO_RUNTIMES: RuntimeId[] = ['llama', 'ollama', 'lmstudio', 'mlx', 'openai-compat']
export interface Discovered extends Listed { id: string; label: string; base: string; runtime: RuntimeId }

/**
 * Every model that every running local server offers, so the picker can show them all at once.
 * The owner's pick is asked first and wins a duplicate id; a server that is down or errors adds nothing.
 */
export async function discoverLocal(o: { chosen?: string; endpoint?: string; fetch?: typeof fetch } = {}): Promise<{ models: Discovered[]; status: Map<RuntimeId, RuntimeStatus> }> {
  const f = o.fetch ?? fetch
  const first = RUNTIME_IDS.includes(o.chosen as RuntimeId) ? [o.chosen as RuntimeId] : []
  const ids = [...new Set<RuntimeId>([...first, ...AUTO_RUNTIMES])].filter((id) => id !== 'openai-compat' || !!o.endpoint)
  const status = new Map<RuntimeId, RuntimeStatus>()
  const found = await Promise.all(ids.map(async (id) => {
    const st = await detectRuntime(id, { endpoint: o.endpoint, fetch: f })
    status.set(id, st)
    if (!st.running) return [] as Discovered[]
    const base = baseFor(id, o.endpoint)
    const rows = await listAt(base, f).catch(() => [])
    return rows.map((m) => ({ ...m, base, runtime: id }))
  }))
  const seen = new Set<string>()
  const models = found.flat().filter((m) => !seen.has(m.id) && !!seen.add(m.id))
  return { models, status }
}
