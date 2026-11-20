import { log } from '../../log.js';
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { MemoryStore, Provision, RagDoc, Retrieval } from '../../slots.js'
import { offline } from '../../offline.js'
import { resolveKey } from '../../providers/keys.js'
import { errMsg } from '../../util.js'
import { files } from '../files/tools.js'
import type { PluginManifest, PluginStatus } from '../types.js'
import { chunkKindOf } from './chunk.js'
import type { Embedder } from './embedder.js'
import { FireworksEmbedder, NO_KEY } from './fireworks.js'
import { localEmbedCold, runtimeFor, warmLocalEmbed } from '../local/index.js'
import { DIMS, truncateNormalize } from './embedder.js'
import { embedDownload, embedServer, MODEL, llamaInfo, llamaRerank, setModelsDir, warmLlamaInfo } from './llama.js'
import path from 'node:path'
import { NO_KEY as NO_OPENAI_KEY, OpenAIEmbedder } from './openai.js'
import { notes } from './notes.js'
import { PowerWatch } from './power.js'
import { IndexQueue } from './queue.js'
import { RAG_SCHEMA, RagStore } from './store.js'
import { CtxWeakMap } from '../../rawctx.js'

type Engine = 'local' | 'fireworks' | 'openai' | 'keyword'
const IDLE_STOP_MS = 15 * 60_000

interface State { watch: PowerWatch; queue: IndexQueue; stores: Map<Engine, RagStore>; lastEmbed: number; last?: Engine }
const states = new CtxWeakMap<State>()

/** The engine the owner chose (Settings, app-wide); anything unknown reads as keyword-only. */
const choice = (ctx: Ctx): Engine => { const c = ctx.slots.chosen('retrieval'); return c === 'fireworks' || c === 'openai' || c === 'keyword' ? c : 'local' }
/** OpenAI or Fireworks chosen but its key is missing: the local engine stands in, so indexing keeps going instead of pausing. Adding the key later flips back (one re-index: the vectors differ). */
const resolve = (ctx: Ctx, id: Engine): Engine => ((id === 'openai' || id === 'fireworks') && !resolveKey(ctx, id) ? 'local' : id)
/** The engine in use: the choice, or its local stand-in. */
const chosen = (ctx: Ctx): Engine => (offline() ? 'keyword' : resolve(ctx, choice(ctx))) // a sealed server embeds nothing: no OpenAI call, no model download

function statusOf(ctx: Ctx, id: Engine): PluginStatus {
  if (id === 'fireworks') return resolveKey(ctx, 'fireworks') ? { state: 'ready' } : { state: 'needs_connection', hint: NO_KEY }
  if (id === 'openai') return resolveKey(ctx, 'openai') ? { state: 'ready' } : { state: 'needs_connection', hint: NO_OPENAI_KEY }
  if (id === 'local') {
    if (!runtimeFor(ctx, 'embeddings')?.embed) return { state: 'needs_connection', hint: 'No local model is running' }
    if (ctx.slots.chosen('local-runtime') === 'llama' && embedServer.state() === 'failed') return { state: 'error', error: embedServer.error ?? 'Local model failed' }
  }
  return { state: 'ready' }
}

const record = (ctx: Ctx, source: 'embeddings' | 'rerank', model: string, chars: number): void => {
  try { ctx.usage?.record({ source, model, tokens: { input: Math.ceil(chars / 4), output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } }) } catch { /* the ledger never fails indexing */ }
}
/** ponytail: tokens are estimated (4 chars each); the providers' own usage counts are not read. The Fireworks embedding id is not in the Fireworks price table, so it shows tokens only. */
const counted = (ctx: Ctx, e: Embedder, model: string): Embedder => ({ ...e, embed: async (t, k, o) => { const v = await e.embed(t, k, o); record(ctx, 'embeddings', model, t.reduce((n, x) => n + x.length, 0)); return v }, ready: e.ready?.bind(e) })

const embedderFor = (ctx: Ctx, id: Engine, s: State): Embedder | undefined => {
  if (id === 'fireworks') return counted(ctx, new FireworksEmbedder(() => resolveKey(ctx, 'fireworks')?.key), 'fireworks:qwen3-embedding')
  if (id === 'openai') return counted(ctx, new OpenAIEmbedder(() => resolveKey(ctx, 'openai')?.key), 'openai:text-embedding-3-small')
  if (id !== 'local') return undefined
  // ponytail: one EmbeddingGemma id for every runtime that can serve it, so an existing index is kept. A runtime whose vectors differ needs its own id.
  return counted(ctx, {
    id: MODEL.id, dims: DIMS, minSim: 0.60,
    ready: () => !localEmbedCold(ctx),
    embed: async (t, k, o) => {
      const rt = runtimeFor(ctx, 'embeddings')
      if (!rt?.embed) throw new Error('No local model is running')
      s.lastEmbed = Date.now()
      const rows = await rt.embed(t, { model: 'embeddinggemma', kind: k, signal: o?.signal })
      return rows.map((v) => truncateNormalize(v, DIMS))
    },
  }, 'local:embeddinggemma')
}

function state(ctx: Ctx): State {
  let s = states.get(ctx)
  if (s) return s
  const watch = new PowerWatch()
  const queue: IndexQueue = new IndexQueue({
    work: (n) => store(ctx, chosen(ctx)).embedPending(n),
    queued: () => store(ctx, chosen(ctx)).stats().queued,
    // Not ready (no llama-server, no key): leave docs queued, searchable by keyword, instead of burning their retries.
    // Stop all: the loop exits between batches (a batch in flight finishes); nothing here reads queue.state() for display.
    power: () => { if (ctx.settings.get().halted) return 'paused'; const id = chosen(ctx); return id === 'keyword' ? 'full' : statusOf(ctx, id).state !== 'ready' ? 'paused' : watch.policy(0) },
  })
  s = { watch, queue, stores: new Map(), lastEmbed: 0 }
  states.set(ctx, s)
  watch.onChange((p) => { if (p.ac) queue.kick() })
  return s
}

/** One RagStore per (ctx, engine); only the chosen one reads or writes vectors. The first use after the chosen engine changed drops the other indexes and re-queues. */
function store(ctx: Ctx, id: Engine): RagStore {
  const s = state(ctx)
  let st = s.stores.get(id)
  if (!st) {
    st = new RagStore(ctx.db, embedderFor(ctx, id, s), () => chosen(ctx) === id, async (q, docs, signal) => {
      if (ctx.settings.pluginSetting('retrieval', 'rerank') !== true) return null
      const r = await llamaRerank(q, docs, signal)
      if (r) record(ctx, 'rerank', 'local:reranker', q.length + docs.reduce((n, d) => n + d.length, 0))
      return r
    })
    s.stores.set(id, st)
  }
  if (s.last !== id && chosen(ctx) === id) { s.last = id; if (st.reembed()) s.queue.kick() }
  return st
}

const pausedText = (s: State): string | undefined => {
  const p = s.watch.current()
  return s.watch.policy(0) === 'full' ? undefined : p.pct !== undefined && p.pct < 20 ? 'battery under 20%' : 'on battery'
}

type Engine_ = Retrieval & { removeSource(src: string): number; retryFailed(): number; ids(kind: RagDoc['kind']): string[] }
function wrap(ctx: Ctx, id: Engine): Engine_ {
  const st = () => store(ctx, resolve(ctx, id)), q = () => state(ctx).queue
  return {
    mode: id === 'keyword' ? 'keyword' : 'hybrid',
    upsert: (d) => { st().upsert(d); q().kick() },
    remove: (d) => st().remove(d),
    removeOwner: (o) => st().removeOwner(o),
    removeSource: (src) => st().removeSource(src),
    retryFailed: () => st().retryFailed(),
    ids: (k) => st().ids(k),
    search: (query, o) => st().search(query, o),
    idle: () => q().idle(),
    stats: () => ({ ...st().stats(), ...(id === 'keyword' ? {} : { paused: pausedText(state(ctx)) }) }),
  }
}
const engine = (ctx: Ctx): Engine_ => wrap(ctx, chosen(ctx))

const provision = (id: Engine, label: string, description: string): Provision<'retrieval'> =>
  ({ slot: 'retrieval', id, label, description, impl: (ctx) => wrap(ctx, id), status: (ctx) => { const r = resolve(ctx, id), st = statusOf(ctx, r); return r !== id && st.state !== 'ready' ? statusOf(ctx, id) : st } })

const fileDoc = (f: BotFile): RagDoc => ({ id: `file:${f.id}`, owner: f.agentId, kind: 'file', ref: f.id, title: f.path ?? f.name, text: f.text, ...(f.source ? { source: f.source } : {}), updatedAt: f.updatedAt, chunker: chunkKindOf(f.path ?? f.name, f.kind) })
const indexable = (f: BotFile) => f.kind !== 'image' && f.kind !== 'other'

type Line = Awaited<ReturnType<MemoryStore['list']>>[number]
const memDoc = (l: Line): RagDoc => ({ id: `memory:${l.id}`, owner: l.scope === 'owner' ? 'owner' : l.agentId, kind: 'memory', ref: l.id, title: 'memory', text: l.text, ...(l.source ? { source: l.source } : {}), updatedAt: l.createdAt })

/** Index every file and memory line; drop documents whose source is gone. Meetings push their own. */
export async function sweep(ctx: Ctx): Promise<void> {
  if (ctx.settings.get().halted) return // Stop all: no hashing or queueing until Resume
  const e = engine(ctx)
  e.retryFailed()
  const live = new Set<string>()
  for (const m of files(ctx).meta()) {
    if (!indexable(m)) continue
    const f = files(ctx).get(m.id)
    if (!f) continue
    live.add(`file:${f.id}`)
    e.upsert(fileDoc(f))
  }
  for (const id of e.ids('file')) if (!live.has(id)) e.remove(id)
  try {
    const lines = await ctx.slots.get('memory').list()
    const mem = new Set<string>()
    for (const l of lines) { mem.add(`memory:${l.id}`); e.upsert(memDoc(l)) }
    for (const id of e.ids('memory')) if (!mem.has(id)) e.remove(id)
  } catch { /* no memory provider: nothing to index */ }
}

const SWEEP_DELAY_MS = 3000
const retrieval: PluginManifest = {
  id: 'retrieval',
  halt: () => 0, // indexing honours settings.halted itself (queue power policy + sweep); nothing to abort or count here
  name: 'Document search',
  icon: 'search',
  version: '1.0.0',
  description: 'Hybrid keyword and meaning search over files, memory and meetings',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  collections: [],
  settings: { fields: [{ key: 'rerank', kind: 'toggle', label: 'Rerank search results', desc: 'Reorders the top hits with a local model when one is configured.', default: false, legacy: 'rerank' }] }, // retrieval owns the rerank pass
  schema: RAG_SCHEMA,
  provides: [
    provision('local', 'EmbeddingGemma 2 (local)', 'Hybrid keyword + meaning search; the model runs on this computer'),
    provision('fireworks', 'Qwen3 Embedding (Fireworks)', 'Hybrid search; sends file text to Fireworks for embedding'),
    provision('openai', 'OpenAI text-embedding-3-small', 'Hybrid search; sends file text to OpenAI for embedding'),
    provision('keyword', 'Keyword only', 'Full-text search, no model'),
  ],
  notes: (ctx, agent, m) => notes(ctx, agent, m),
  engineCold: (ctx) => ctx.slots.chosen('retrieval') === 'local' && localEmbedCold(ctx) && (warmLocalEmbed(ctx), true),
  onAgentDelete: (ctx, id) => engine(ctx).removeOwner(id),
  purgeSource: (ctx, src) => engine(ctx).removeSource(src),
  turnEnd: async (ctx, t) => {
    const e = engine(ctx)
    try {
      const m = ctx.slots.get('memory')
      for (const l of [...(await m.list({ agentId: t.agent.id })), ...(await m.list({ scope: 'owner' }))]) e.upsert(memDoc(l))
    } catch { /* no memory provider */ }
  },
  routes: (app, ctx) => {
    app.get('/api/retrieval/status', (c) => {
      const id = choice(ctx), eff = resolve(ctx, id), e = wrap(ctx, eff)
      const llama = llamaInfo(), download = embedDownload()
      return c.json({ provider: id, effective: eff, fallback: eff !== id, mode: e.mode, ...e.stats(), engine: embedServer.state(), ...(llama ? { llama } : {}), ...(download ? { download } : {}), ...(embedServer.state() === 'failed' && embedServer.error ? { error: embedServer.error } : {}) })
    })
  },
  start: (ctx) => {
    setModelsDir(path.join(ctx.cfg.dataRoot, 'models'))
    if (!offline()) void warmLlamaInfo()
    const s = state(ctx)
    s.watch.start()
    let dead = false
    const unsub = ctx.hub.subscribe((channel, payload) => {
      if (dead || channel !== 'canvas') return
      const p = payload as { type?: string; id?: string }
      if (!p.id) return
      try {
        if (p.type === 'deleted') engine(ctx).remove(`file:${p.id}`)
        else if (p.type === 'updated') { const f = files(ctx).get(p.id); if (f && indexable(f)) engine(ctx).upsert(fileDoc(f)) } // canvases share the channel; not a file = ignored
      } catch (e) { log.error('retrieval', `[retrieval] index update failed: ${errMsg(e)}`) }
    })
    const run = () => { if (dead) return; sweep(ctx).then(() => { if (!dead) s.queue.kick() }).catch((e) => log.error('retrieval', `[retrieval] sweep failed: ${errMsg(e)}`)) }
    setTimeout(run, SWEEP_DELAY_MS).unref() // off the boot path: the first sweep hashes every file synchronously
    const hourly = setInterval(run, 3_600_000) // ponytail: a sweep skipped while halted is retried only on the next hourly tick (up to 1h after Resume); queued docs resume at once via the settings event below
    let wasHalted = ctx.settings.get().halted
    const offSettings = ctx.hub.subscribe((channel, payload) => { if (channel !== 'settings') return; const h = !!(payload as { halted?: boolean }).halted; if (wasHalted && !h && !dead) s.queue.kick(); wasHalted = h })
    const idle = setInterval(() => { if (!dead && s.lastEmbed && Date.now() - s.lastEmbed > IDLE_STOP_MS && embedServer.state() !== 'off') { embedServer.stop(); s.lastEmbed = 0 } }, 60_000)
    hourly.unref(); idle.unref()
    return () => { dead = true; unsub(); offSettings(); clearInterval(hourly); clearInterval(idle); s.queue.stop(); embedServer.stop(); s.watch.stop() }
  },
}
export default retrieval
