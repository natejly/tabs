import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { embedServer, LlamaEmbedder, LlamaServer, llamaInfo } from '../retrieval/llama.js'
import type { LocalRuntime } from '../../slots.js'
import { open, seal } from '../../secrets.js'
import { HttpError } from '../../util.js'
import { tierModel } from '../../providers/models.js'
import type { PluginManifest } from '../types.js'
import {
  baseFor, cachedStatus, completionRows, chatAt, detectRuntime, embedAt, listAt, localQuickReady, logprobsAt,
  pickRuntime, QUICK_GGUF, quickModelCached, RUNTIME_IDS, RUNTIME_LABEL, setCachedStatus, type RuntimeId, type RuntimeRow,
} from './runtime.js'
import { CtxWeakMap } from '../../rawctx.js'

interface Saved { url: string; enc?: string; last4?: string }
const saved = (ctx: Ctx): Saved => {
  const raw = kvGet(ctx.db, 'local_endpoint')
  if (!raw) return { url: '' }
  try { return JSON.parse(raw) as Saved } catch { return { url: '' } }
}
export const endpointOf = (ctx: Ctx): string => saved(ctx).url ?? ''
export const localKey = (ctx: Ctx): string | undefined => {
  const s = saved(ctx)
  if (!s.enc) return undefined
  try { return open(ctx.cfg.dataRoot, s.enc) } catch { return undefined }
}
export function saveEndpoint(ctx: Ctx, url: string, key?: string): void {
  const prev = saved(ctx)
  const next: Saved = { url: url.replace(/\/$/, '') }
  if (key) { next.enc = seal(ctx.cfg.dataRoot, key); next.last4 = key.slice(-4) }
  else if (prev.enc) { next.enc = prev.enc; next.last4 = prev.last4 }
  kvSet(ctx.db, 'local_endpoint', JSON.stringify(next))
}

export function runtimeRows(ctx: Ctx): RuntimeRow[] {
  const endpoint = endpointOf(ctx)
  return RUNTIME_IDS.map((id) => {
    const c = cachedStatus(id)
    const info = id === 'llama' ? llamaInfo() : null
    const installed = id === 'llama' ? !!info : id === 'openai-compat' ? !!endpoint : c.installed
    const version = id === 'llama' ? (info?.version || c.version) : c.version
    const running = c.running
    const logprobs = id === 'mlx' ? false : id === 'llama' ? localQuickReady(version) : true
    return { id, installed, running, ...(version ? { version } : {}), logprobs, embeddings: true }
  })
}

const quickServers = new Map<string, LlamaServer>()
const quickServer = (model: string) => {
  const gguf = QUICK_GGUF[model]
  if (!gguf) return undefined
  let s = quickServers.get(model)
  if (!s) { s = new LlamaServer(() => ['-hf', gguf]); quickServers.set(model, s) }
  return s
}

export function makeRuntime(ctx: Ctx, id: RuntimeId): LocalRuntime {
  const base = () => baseFor(id, endpointOf(ctx))
  const key = () => localKey(ctx) || 'local'
  const live = () => detectRuntime(id, { endpoint: endpointOf(ctx) }).then((s) => { setCachedStatus(id, s); return s })
  const rt: LocalRuntime = {
    detect: live,
    listModels: () => listAt(base()),
    chat: (o) => chatAt(base(), o, key()),
    complete: (o) => chatAt(base(), { model: o.model, messages: [{ role: 'user', content: o.prompt }], signal: o.signal }, key()),
  }
  if (id === 'llama') {
    rt.logprobs = async (o) => {
      if (!localQuickReady(llamaInfo()?.version)) throw new Error('This llama.cpp build cannot score answers')
      const server = quickServer(o.model)
      if (!server) throw new Error('Unknown local model')
      // a cold start (load, or the first -hf download) must not stall a latency-path check: start it, skip this one
      if (server.state() !== 'ready') { void server.ensure().catch(() => {}); throw new Error('Local quick model is warming up') }
      const { port } = await server.ensure()
      return completionRows(`http://127.0.0.1:${port}`, o.prompt, o.n, fetch, o.signal)
    }
    rt.embed = async (texts, o) => {
      const vecs = await new LlamaEmbedder().embed(texts, o?.kind ?? 'document', { signal: o?.signal })
      return vecs.map((v) => Array.from(v))
    }
  } else if (id !== 'mlx') {
    rt.logprobs = (o) => logprobsAt(base(), o.model.replace(/^local:/, ''), o.prompt, o.n, key(), fetch, o.signal)
    rt.embed = (texts, o) => embedAt(base(), texts, { ...o, model: 'embeddinggemma' }, key(), fetch)
  } else {
    rt.embed = (texts, o) => embedAt(base(), texts, { ...o, model: 'embeddinggemma' }, key(), fetch)
  }
  return rt
}

const forced = new CtxWeakMap<LocalRuntime | null>()
/** Test hook. `undefined` clears it; `null` forces "no runtime" for this ctx only. */
export function setRuntimeForTest(ctx: Ctx, rt: LocalRuntime | null | undefined): void {
  if (rt === undefined) forced.delete(ctx)
  else forced.set(ctx, rt)
}

/** Only the owner's own pick. `slots.chosen` falls back to a dynamic default (the first running runtime), which would pass for a pick and beat llama.cpp for embeddings. */
const explicitPick = (ctx: Ctx): string | undefined => ctx.settings.get().capabilities['local-runtime']

/** The runtime that should serve `need`. The owner's pick wins when it can; otherwise the first one that can. */
export function runtimeFor(ctx: Ctx, need?: 'logprobs' | 'embeddings'): LocalRuntime | undefined {
  if (forced.has(ctx)) return forced.get(ctx) ?? undefined
  const id = pickRuntime(runtimeRows(ctx), need === 'embeddings' ? explicitPick(ctx) : ctx.slots.chosen('local-runtime'), need)
  return id ? makeRuntime(ctx, id as RuntimeId) : undefined
}

/**
 * Runtime that scores quick checks for `model`. llama.cpp wins (it starts the quick GGUF itself); else the first other logprobs runtime.
 * `cachedOnly` (the no-key fallback) accepts only llama.cpp with the GGUF already downloaded, so nothing is fetched behind the owner's back.
 */
export function quickRuntime(ctx: Ctx, model: string, cachedOnly = false): LocalRuntime | undefined {
  if (forced.has(ctx)) return forced.get(ctx) ?? undefined
  const rows = runtimeRows(ctx)
  const llama = rows.find((r) => r.id === 'llama')!
  if (llama.logprobs && (llama.installed || llama.running) && (!cachedOnly || quickModelCached(model))) return makeRuntime(ctx, 'llama')
  const id = cachedOnly ? undefined : pickRuntime(rows.filter((r) => r.id !== 'llama'), ctx.slots.chosen('local-runtime'), 'logprobs')
  return id ? makeRuntime(ctx, id as RuntimeId) : undefined
}

/** A local server is up that can answer chat requests (background-model fallback). */
export const localChatReady = (ctx: Ctx): boolean => forced.has(ctx) ? !!forced.get(ctx) : runtimeRows(ctx).some((r) => r.running)

export function activeBase(ctx: Ctx): string {
  const id = (pickRuntime(runtimeRows(ctx), ctx.slots.chosen('local-runtime')) ?? 'openai-compat') as RuntimeId
  const b = baseFor(id, endpointOf(ctx))
  if (!b) throw new Error('No local model server is running')
  return b
}

/** True when a local embed would have to wait, or no runtime can embed. */
export function localEmbedCold(ctx: Ctx): boolean {
  const id = pickRuntime(runtimeRows(ctx), explicitPick(ctx), 'embeddings')
  if (!id) return true
  return id === 'llama' && embedServer.state() !== 'ready'
}
export function warmLocalEmbed(ctx: Ctx): void {
  if (pickRuntime(runtimeRows(ctx), explicitPick(ctx), 'embeddings') === 'llama') void embedServer.ensure().catch(() => {})
}

export async function refreshRuntimes(ctx: Ctx): Promise<RuntimeRow[]> {
  await Promise.all(RUNTIME_IDS.map(async (id) => setCachedStatus(id, await detectRuntime(id, { endpoint: endpointOf(ctx) }))))
  return runtimeRows(ctx)
}

let listed: { at: number; id: string; models: { id: string; label: string }[] } | undefined
/** Models from the active runtime, when it is running. Cached for 30s so the picker does not probe on every settings read. */
export async function listedLocal(ctx: Ctx): Promise<{ id: string; label: string }[]> {
  const id = ctx.slots.chosen('local-runtime')
  const row = runtimeRows(ctx).find((r) => r.id === id)
  if (!row?.running) return []
  if (listed && listed.id === id && Date.now() - listed.at < 30_000) return listed.models
  try {
    const models = (await makeRuntime(ctx, id as RuntimeId).listModels()).map((m) => ({ id: `local:${m.id}`, label: m.label }))
    listed = { at: Date.now(), id, models }
    return models
  } catch { return [] }
}

function statusFor(ctx: Ctx, id: RuntimeId) {
  const row = runtimeRows(ctx).find((r) => r.id === id)!
  const ok = id === 'openai-compat' || row.running || (id === 'llama' && row.installed)
  return ok ? { state: 'ready' as const } : { state: 'needs_connection' as const, hint: row.installed ? 'Installed, not running' : 'Not installed' }
}

const local: PluginManifest = {
  id: 'local',
  halt: () => 0, // start() only installs the low-tier fallback hook; no in-flight work
  name: 'Local models',
  icon: 'terminal',
  version: '1.0.0',
  description: 'Local model servers',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  provides: RUNTIME_IDS.map((id) => ({
    slot: 'local-runtime' as const,
    id,
    label: RUNTIME_LABEL[id],
    description: id === 'openai-compat' ? 'Any OpenAI-compatible server' : RUNTIME_LABEL[id],
    impl: (ctx: Ctx) => makeRuntime(ctx, id),
    status: (ctx: Ctx) => statusFor(ctx, id),
  })),
  // no usable key or plan sign-in for a provider, but a local server runs: the low tier falls back to it.
  // session.js is imported lazily: it registers itself with providers/keys at load, which imports this file.
  start: (ctx) => {
    let dead = false
    void import('../chatgpt/session.js').then(({ readFlag }) => {
      if (dead) return
      ctx.settings.lowFallback = (p) => (ctx.settings.keyed?.(p) || (p === 'openai' && readFlag(ctx).status === 'connected') || !localChatReady(ctx) ? undefined : tierModel('local', 'low'))
    })
    return () => { dead = true; ctx.settings.lowFallback = undefined }
  },
  routes: (app, ctx) => {
    app.get('/api/local-runtimes', async (c) => {
      const runtimes = await refreshRuntimes(ctx)
      const s = saved(ctx)
      return c.json({ active: ctx.slots.chosen('local-runtime'), endpoint: s.url, ...(s.last4 ? { last4: s.last4 } : {}), runtimes: runtimes.map((r) => ({ ...r, label: RUNTIME_LABEL[r.id as RuntimeId] ?? r.id })) })
    })
    app.put('/api/local-endpoint', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const body = z.object({ url: z.string().trim().max(300), key: z.string().max(500).optional() }).parse(await c.req.json())
      if (body.url && !/^https?:\/\/\S+$/.test(body.url)) throw new HttpError(400, 'Enter an http address')
      saveEndpoint(ctx, body.url, body.key)
      setCachedStatus('openai-compat', await detectRuntime('openai-compat', { endpoint: body.url.replace(/\/$/, '') }))
      return c.json({ url: endpointOf(ctx) })
    })
  },
}
export default local
