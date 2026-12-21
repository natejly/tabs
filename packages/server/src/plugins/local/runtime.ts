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
/** The "Other server" may be a hosted API: its probe gets the list timeout, local probes stay at 400 ms. */
const LIST_TIMEOUT = 3000
const bearer = (key?: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {})
async function get(url: string, f: typeof fetch, o: { key?: string; timeout?: number } = {}): Promise<{ status: number; text: string } | undefined> {
  try {
    const res = await f(url, { headers: bearer(o.key), signal: AbortSignal.timeout(o.timeout ?? TIMEOUT) })
    return { status: res.status, text: (await res.text().catch(() => '')).slice(0, 400) }
  } catch { return undefined }
}
/** Like get, but the whole body and a timeout that suits a model list (get keeps 400 chars for status probes, which cuts a JSON list mid-way). */
async function getJson(url: string, f: typeof fetch, key?: string): Promise<{ status: number; text: string } | undefined> {
  try {
    const res = await f(url, { headers: bearer(key), signal: AbortSignal.timeout(LIST_TIMEOUT) })
    return { status: res.status, text: await res.text().catch(() => '') }
  } catch { return undefined }
}
const up = (r: { status: number } | undefined) => !!r && (r.status === 200 || r.status === 401)

/** The base each "Other server" address resolved to: the address as typed, or (an older saved address) the address plus /v1. */
const resolvedBases = new Map<string, string>()
const trimSlash = (u: string): string => u.replace(/\/+$/, '')
/** Forget what an address resolved to (the owner edited the endpoint). */
export const forgetResolvedBase = (endpoint?: string): void => { if (endpoint === undefined) resolvedBases.clear(); else resolvedBases.delete(trimSlash(endpoint)) }
/**
 * The address as typed answers `<base>/models` (200, or 401 when the key is missing or wrong). When it does not and the address does not end in /v1,
 * one retry with /v1 appended keeps an older saved `http://127.0.0.1:8000` working. The winner is remembered per address.
 */
export async function resolveBase(endpoint: string, f: typeof fetch = fetch, key?: string): Promise<{ base: string; probe?: { status: number } }> {
  const typed = trimSlash(endpoint)
  if (!typed) return { base: '' }
  const known = resolvedBases.get(typed)
  const first = known ?? typed
  const probe = await get(`${first}/models`, f, { key, timeout: LIST_TIMEOUT })
  if (up(probe)) { resolvedBases.set(typed, first); return { base: first, probe } }
  if (known || /\/v1$/.test(typed)) return { base: first, probe }
  const retry = await get(`${typed}/v1/models`, f, { key, timeout: LIST_TIMEOUT })
  if (up(retry)) { resolvedBases.set(typed, `${typed}/v1`); return { base: `${typed}/v1`, probe: retry } }
  return { base: typed, probe: probe ?? retry }
}

export async function detectRuntime(id: RuntimeId, o: { fetch?: typeof fetch; endpoint?: string; installed?: boolean; version?: string; key?: string } = {}): Promise<RuntimeStatus> {
  const f = o.fetch ?? fetch
  if (id === 'openai-compat') {
    const endpoint = trimSlash(o.endpoint ?? '')
    const installed = o.installed ?? !!endpoint
    const { probe } = await resolveBase(endpoint, f, o.key)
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
    const u = trimSlash(endpoint)
    return u ? (resolvedBases.get(u) ?? u) : ''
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
export async function listAt(base: string, f: typeof fetch = fetch, key?: string): Promise<({ id: string; label: string } & Listed)[]> {
  if (!base) return []
  const origin = base.replace(/\/v1$/, '')
  const tags = origin.includes('11434') ? await getJson(`${origin}/api/tags`, f) : undefined
  if (tags && tags.status === 200) {
    const names = ((JSON.parse(tags.text) as { models?: { name?: string }[] }).models ?? []).map((m) => m.name ?? '').filter((n) => n && !SKIP.test(n))
    return Promise.all(names.map(async (id) => ({ id, label: id, ...(await ollamaShow(origin, id, f)) })))
  }
  const res = await getJson(`${base}/models`, f, key)
  if (!res || res.status !== 200) return []
  let body: { data?: ({ id?: string } & Record<string, unknown>)[] }
  try { body = JSON.parse(res.text) as typeof body } catch { return [] }
  const data = body.data ?? []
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
export async function discoverLocal(o: { chosen?: string; endpoint?: string; key?: string; fetch?: typeof fetch } = {}): Promise<{ models: Discovered[]; status: Map<RuntimeId, RuntimeStatus> }> {
  const f = o.fetch ?? fetch
  const first = RUNTIME_IDS.includes(o.chosen as RuntimeId) ? [o.chosen as RuntimeId] : []
  const ids = [...new Set<RuntimeId>([...first, ...AUTO_RUNTIMES])].filter((id) => id !== 'openai-compat' || !!o.endpoint)
  const status = new Map<RuntimeId, RuntimeStatus>()
  const found = await Promise.all(ids.map(async (id) => {
    const st = await detectRuntime(id, { endpoint: o.endpoint, key: o.key, fetch: f })
    status.set(id, st)
    if (!st.running) return [] as Discovered[]
    const base = baseFor(id, o.endpoint)
    const rows = await listAt(base, f, id === 'openai-compat' ? o.key : undefined).catch(() => [])
    return rows.map((m) => ({ ...m, base, runtime: id }))
  }))
  const seen = new Set<string>()
  const models = found.flat().filter((m) => !seen.has(m.id) && !!seen.add(m.id))
  return { models, status }
}
