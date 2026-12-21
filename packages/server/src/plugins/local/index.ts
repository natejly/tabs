import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { embedServer, LlamaEmbedder, llamaInfo } from '../retrieval/llama.js'
import type { LocalRuntime } from '../../slots.js'
import { open, seal } from '../../secrets.js'
import { HttpError } from '../../util.js'
import { isCliChat } from '../../providers/models.js'
import type { PluginManifest } from '../types.js'
import {
  baseFor, cachedStatus, forgetResolvedBase, chatAt, detectRuntime, discoverLocal, embedAt, listAt, localQuickReady,
  pickRuntime, RUNTIME_IDS, RUNTIME_LABEL, setCachedStatus, type RuntimeId, type RuntimeRow,
} from './runtime.js'
import { CtxWeakMap } from '../../rawctx.js'
import { rememberSecret } from '../../redact.js'
import { noteModels } from '../../providers/registry.js'
import { planConfig } from '../claude-plan/status.js'

interface Saved { url: string; enc?: string; last4?: string; models?: string[] }
const saved = (ctx: Ctx): Saved => {
  const raw = kvGet(ctx.db, 'local_endpoint')
  if (!raw) return { url: '' }
  try { return JSON.parse(raw) as Saved } catch { return { url: '' } }
}
/** Hand-typed model ids for a host whose list is missing or short: trimmed, deduped, at most 50, each at most 200 characters with no spaces. */
export function cleanModelIds(raw: string[]): string[] {
  const ids = [...new Set(raw.map((m) => m.trim()).filter(Boolean))]
  if (ids.length > 50) throw new HttpError(400, 'At most 50 model ids')
  for (const id of ids) {
    if (id.length > 200) throw new HttpError(400, 'A model id is at most 200 characters')
    if (/\s/.test(id)) throw new HttpError(400, `A model id has no spaces: ${id.slice(0, 40)}`)
  }
  return ids
}
/** The saved "Other server" address, else BOATHOUSE_LOCAL_URL (an OpenAI-compatible server, for example http://127.0.0.1:9090/v1). */
export const endpointOf = (ctx: Ctx): string => saved(ctx).url || (process.env.BOATHOUSE_LOCAL_URL ?? '').trim().replace(/\/$/, '')
export const localKey = (ctx: Ctx): string | undefined => {
  const s = saved(ctx)
  if (!s.enc) return undefined
  try { const k = open(ctx.cfg.dataRoot, s.enc); rememberSecret(k); return k } catch { return undefined }
}
/** The key for a request about to go to `base`: the saved one only for the saved "Other server", never for Ollama, llama.cpp, LM Studio, MLX, LiteLLM or any other address. */
export function keyForBase(ctx: Ctx, base: string): string | undefined {
  const url = saved(ctx).url
  if (!url || !base || baseFor('openai-compat', url) !== base.replace(/\/$/, '')) return undefined
  return localKey(ctx)
}
export function saveEndpoint(ctx: Ctx, url: string, key?: string, models?: string[]): void {
  const prev = saved(ctx)
  const next: Saved = { url: url.replace(/\/$/, '') }
  if (key) { rememberSecret(key); next.enc = seal(ctx.cfg.dataRoot, key); next.last4 = key.slice(-4) }
  else if (prev.enc && prev.url && next.url === prev.url) { next.enc = prev.enc; next.last4 = prev.last4 } // a key belongs to the address it was typed for: a new or cleared address starts without one
  const ids = models ?? prev.models
  if (ids?.length) next.models = ids
  forgetResolvedBase(prev.url); forgetResolvedBase(next.url)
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

export function makeRuntime(ctx: Ctx, id: RuntimeId): LocalRuntime {
  const base = () => baseFor(id, endpointOf(ctx))
  const key = () => (id === 'openai-compat' ? keyForBase(ctx, base()) : undefined) || 'local'
  const live = () => detectRuntime(id, { endpoint: endpointOf(ctx), key: id === 'openai-compat' ? localKey(ctx) : undefined }).then((s) => { setCachedStatus(id, s); return s })
  const rt: LocalRuntime = {
    detect: live,
    listModels: () => listAt(base(), fetch, id === 'openai-compat' ? localKey(ctx) : undefined),
    chat: (o) => chatAt(base(), o, key()),
    complete: (o) => chatAt(base(), { model: o.model, messages: [{ role: 'user', content: o.prompt }], signal: o.signal }, key()),
  }
  if (id === 'llama') {
    rt.embed = async (texts, o) => {
      const vecs = await new LlamaEmbedder().embed(texts, o?.kind ?? 'document', { signal: o?.signal })
      return vecs.map((v) => Array.from(v))
    }
  } else if (id !== 'mlx') {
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

/** A local server is up that can answer chat requests (background-model fallback). */
export const localChatReady = (ctx: Ctx): boolean => forced.has(ctx) ? !!forced.get(ctx) : runtimeRows(ctx).some((r) => r.running)

export function activeBase(ctx: Ctx): string {
  const id = (pickRuntime(runtimeRows(ctx), ctx.slots.chosen('local-runtime')) ?? 'openai-compat') as RuntimeId
  const b = baseFor(id, endpointOf(ctx))
  if (!b) throw new Error('No local model server is running')
  return b
}

/** `local:<id>` model id -> the server base that listed it, filled by every listing (picker reads and the background poll). */
const served = new CtxWeakMap<Map<string, string>>()
/** The server that serves this model: the one that listed it, else the owner's pick (a tier id such as `local:default`), else any server that is up. */
export function localBaseFor(ctx: Ctx, model?: string): string {
  const id = (model ?? '').replace(/^local:/, '')
  const map = served.get(ctx)
  const hit = id ? map?.get(id) : undefined
  if (hit) return hit
  try { return activeBase(ctx) } catch (e) {
    const any = map ? [...map.values()][0] : undefined
    if (any) return any
    throw e
  }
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
  await Promise.all(RUNTIME_IDS.map(async (id) => setCachedStatus(id, await detectRuntime(id, { endpoint: endpointOf(ctx), key: localKey(ctx) }))))
  return runtimeRows(ctx)
}

type LocalModel = { id: string; label: string; contextWindow?: number; vision?: boolean; tools?: boolean }
const listed = new CtxWeakMap<{ at: number; models: LocalModel[] }>()
/**
 * Models from every running local server (llama.cpp, Ollama, LM Studio, MLX, the saved or BOATHOUSE_LOCAL_URL server), shown in the picker under the Local group.
 * Servers are probed here, so a model server started after the app appears without opening Settings. Cached for 30s (`fresh` skips the cache).
 */
export async function listedLocal(ctx: Ctx, fresh = false): Promise<LocalModel[]> {
  const hit = listed.get(ctx)
  if (!fresh && hit && Date.now() - hit.at < 30_000) return hit.models
  const endpoint = endpointOf(ctx)
  const { models: found, status } = await discoverLocal({ chosen: ctx.slots.chosen('local-runtime'), endpoint, key: localKey(ctx) })
  for (const [id, st] of status) setCachedStatus(id, st)
  // Hand-typed ids ride along even when the host has no working /models; a listed id wins a duplicate.
  const have = new Set(found.map((m) => m.id))
  const typedBase = baseFor('openai-compat', endpoint)
  const typed: { id: string; label: string; base: string }[] = endpoint ? (saved(ctx).models ?? []).filter((id) => !have.has(id)).map((id) => ({ id, label: id, base: typedBase })) : []
  const all: { id: string; label: string; base: string; contextWindow?: number; vision?: boolean; tools?: boolean }[] = [...found, ...typed]
  served.set(ctx, new Map(all.map((m) => [m.id, m.base])))
  const models = all.map((m) => ({ id: `local:${m.id}`, label: m.label, ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}), ...(m.vision !== undefined ? { vision: m.vision } : {}), ...(m.tools !== undefined ? { tools: m.tools } : {}) }))
  noteModels(models.map((m) => ({ ...m, pays: 'local' as const })))
  listed.set(ctx, { at: Date.now(), models })
  return models
}

/** A model a running server really listed (cached by the poll), for the low-tier fallback: a made-up id such as `local:default` is a 404 on Ollama. */
const firstListedLocal = (ctx: Ctx): string | undefined => listed.get(ctx)?.models[0]?.id
/** Test hook: seed the listing cache. */
export const setListedForTest = (ctx: Ctx, models: LocalModel[]): void => { listed.set(ctx, { at: Date.now(), models }) }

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
  // opencode, Cursor and Grok sign in through their CLI, so they keep their own low tier; the Claude plan does too while it is on (only a plan that is off leaves the Bot's provider unable to run).
  // session.js is imported lazily: it registers itself with providers/keys at load, which imports this file.
  start: (ctx) => {
    let dead = false
    // Keep the model -> server map and the Running badges fresh without a UI open (a Bot may be on local:<model> after a restart).
    const poll = () => { if (!dead) void listedLocal(ctx, true).catch(() => {}) }
    poll()
    const timer = setInterval(poll, 30_000); timer.unref()
    void import('../chatgpt/session.js').then(({ readFlag }) => {
      if (dead) return
      ctx.settings.lowFallback = (p) => (p === 'opencode' || isCliChat(p) || (p === 'claude-cli' && planConfig(ctx).enabled) || (p === 'openai' && readFlag(ctx).status === 'connected') || !localChatReady(ctx) ? undefined : firstListedLocal(ctx))
    })
    return () => { dead = true; clearInterval(timer); ctx.settings.lowFallback = undefined }
  },
  routes: (app, ctx) => {
    app.get('/api/local-runtimes', async (c) => {
      const runtimes = await refreshRuntimes(ctx)
      const s = saved(ctx)
      return c.json({ active: ctx.slots.chosen('local-runtime'), endpoint: s.url, ...(s.last4 ? { last4: s.last4 } : {}), models: s.models ?? [], runtimes: runtimes.map((r) => ({ ...r, label: RUNTIME_LABEL[r.id as RuntimeId] ?? r.id })) })
    })
    app.put('/api/local-endpoint', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const body = z.object({ url: z.string().trim().max(300), key: z.string().max(500).optional(), models: z.array(z.string().max(200)).max(50).optional() }).parse(await c.req.json())
      if (body.url && !/^https?:\/\/\S+$/.test(body.url)) throw new HttpError(400, 'Enter an http address')
      const models = body.models ? cleanModelIds(body.models) : undefined
      saveEndpoint(ctx, body.url, body.key, models)
      listed.delete(ctx)
      setCachedStatus('openai-compat', await detectRuntime('openai-compat', { endpoint: body.url.replace(/\/$/, ''), key: localKey(ctx) }))
      return c.json({ url: endpointOf(ctx) })
    })
  },
}
export default local
