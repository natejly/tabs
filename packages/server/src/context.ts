import type { Agent, SystemPromptResponse, ContextKind, ContextOverride, ContextResponse, ContextSource } from '@boathouse/protocol'
import type { Msg } from './claude.js'
import { loadedTools } from './toolsearch.js'
import { agentForTurn } from './turnhooks.js'
import { providerOf } from './providers/models.js'
import { capsOf } from './providers/caps.js'
import type { Ctx } from './ctx.js'
import { withoutSummaries } from './plugins/core/ctxindex.js'
import { buildSnapshot, buildSystem, contextParts } from './snapshot.js'
import { scrubText } from './plugins/ctxpanel/request.js'

/** Context window (tokens): the owner's override, else what the provider's model list said, else the built-in table or 200k (see providers/caps.ts). */
export { DEFAULT_WINDOW } from './providers/caps.js'
export const contextWindow = (model: string): number => capsOf(model).contextWindow

const est = (s: string): number => Math.ceil(s.length / 4)

export type Seg = Omit<ContextSource, 'cachedTokens'>
/**
 * Segments in request order -> sources with how much of each sits inside the prefix the last request read from cache.
 * The estimate and the real request differ, so the real cache-read share (`cacheRead / used`) is applied to the estimated total.
 */
export function layout(segs: Seg[], cacheRead: number, used: number): { sources: ContextSource[]; estimated: number } {
  const estimated = segs.reduce((n, g) => n + g.tokens, 0)
  let room = used > 0 ? Math.min(estimated, Math.round((cacheRead / used) * estimated)) : 0
  const sources = segs.map((g) => {
    const cachedTokens = Math.min(g.tokens, room)
    room -= cachedTokens
    return { ...g, cachedTokens }
  })
  return { sources, estimated }
}

const IMAGE_TOKENS = 1500, DOC_CAP = 5000 // ponytail: flat per-block guess; the real count is in the last request's usage
const blocksOf = (m: Msg): Exclude<Msg['content'], string> => (typeof m.content === 'string' ? [{ type: 'text', text: m.content } as never] : m.content)
const isAttachment = (b: { type: string }) => b.type === 'image' || b.type === 'document'
const textOf = (m: Msg): string => blocksOf(m).flatMap((b) => (b.type === 'text' ? [(b as { text: string }).text] : [])).join('\n')

const kindOf = (g: ContextSource['group']): ContextKind =>
  g === 'tools' ? 'tools' : g === 'memory' ? 'memory' : g === 'files' || g === 'index' || g === 'attachments' ? 'files' : g === 'system' || g === 'plugin' ? 'system' : 'chat'

/** Split a chat's messages into history, tool results, attachments and the latest owner message (token estimates). `skip` drops indexes a plugin's sources already represent. */
export function messageTokens(msgs: Msg[], skip: (i: number) => boolean = () => false): { history: number; attachments: number; latest: number; results: number } {
  let li = -1
  msgs.forEach((m, i) => { if (!skip(i) && m.role === 'user' && textOf(m).trim() && !blocksOf(m).some((b) => b.type === 'tool_result')) li = i })
  let attachments = 0, history = 0, latest = 0, results = 0
  msgs.forEach((m, i) => {
    if (skip(i)) return
    const rest: unknown[] = []
    for (const b of blocksOf(m)) {
      if (isAttachment(b)) attachments += b.type === 'image' ? IMAGE_TOKENS : Math.min(DOC_CAP, est(JSON.stringify(b)))
      else rest.push(b)
    }
    const n = est(JSON.stringify(rest))
    if (m.role === 'user' && blocksOf(m).some((b) => b.type === 'tool_result')) results += n
    else if (i === li) latest += n
    else history += n
  })
  return { history, attachments, latest, results }
}

/** Dev mode: the system blocks the next owner turn would send, built the way the loop builds them (same snapshot + buildSystem), secrets scrubbed. */
export async function systemPromptReport(ctx: Ctx, base: Agent): Promise<SystemPromptResponse> {
  const agent = agentForTurn(ctx, base, base.currentSessionId)
  const model = ctx.usage.last(agent.currentSessionId)?.model || ctx.settings.modelFor(agent)
  const snap = buildSnapshot(ctx, agent, { provider: providerOf(model), session: agent.currentSessionId })
  const sys = await withoutSummaries(() => buildSystem(ctx, agent, snap))
  const blocks = sys.map((b) => ({ text: scrubText(ctx, b.text), cached: 'cache_control' in b && !!b.cache_control }))
  return { blocks, chars: blocks.reduce((n, b) => n + b.text.length, 0) }
}

/** Context bar data: real size of the session's last request, plus chars/4 estimates of what the prompt is made of. */
export async function contextReport(ctx: Ctx, base: Agent, preview?: ContextOverride): Promise<ContextResponse> {
  const agent = preview ? { ...base, context: preview } : agentForTurn(ctx, base, base.currentSessionId) // preview: not saved; else this chat's overrides
  if (preview) (agent as Agent & Record<symbol, true>)[Symbol.for('boathouse.contextPreview')] = true // OptMem: live wake, not the session pin
  const last = ctx.usage.last(agent.currentSessionId)
  const model = last?.model || ctx.settings.modelFor(agent)
  const used = last?.used ?? 0
  const snap = buildSnapshot(ctx, agent, { provider: providerOf(model), session: agent.currentSessionId })
  const sys = await withoutSummaries(() => buildSystem(ctx, agent, snap)) // a preview never starts a paid summary
  const owned = new Set(snap.owner.values())
  const memory = ctx.plugins.list().find((m) => m.id === 'memory' && owned.has(m.id))
  let mem = 0
  try { mem = est([(await memory?.context?.(ctx, agent, (t) => snap.owner.has(t))) ?? ''].flat().join('')) } catch { /* context failures are logged by buildSystem */ }
  const persona = sys.slice(0, 2).reduce((n, b) => n + est(b.text), 0)
  const blocks = sys.slice(2).reduce((n, b) => n + est(b.text), 0)
  const tools = est(JSON.stringify(snap.params.filter((p) => !(p as { defer_loading?: boolean }).defer_loading)))
  const files = Math.max(0, blocks - mem)
  const conversation = Math.max(0, used - persona - tools - mem - files)
  // Sources, in request order: tools, system, messages.
  const loaded = new Set(snap.local ? loadedTools(ctx, agent.currentSessionId) : [])
  const live = snap.params.filter((p) => !(p as { defer_loading?: boolean }).defer_loading)
  const isLoaded = (p: unknown) => loaded.has((p as { name?: string }).name ?? '')
  const extras = ctx.plugins.list().flatMap((p) => {
    try { const x = p.contextSources?.(ctx, agent, agent.currentSessionId); return x ? [x] : [] } catch { return [] }
  })
  const skip = (i: number) => extras.some((e) => e.cover?.(i))
  const msgs = messageTokens(ctx.msgs.load(agent.currentSessionId), skip)
  const segs: Seg[] = [
    { id: 'tools:hot', label: 'Tools (always loaded)', group: 'tools', kind: 'tools', tokens: est(JSON.stringify(live.filter((p) => !isLoaded(p)))) },
    ...(loaded.size ? [{ id: 'tools:loaded', label: 'Tools (loaded by search)', group: 'tools' as const, kind: 'tools' as const, tokens: est(JSON.stringify(live.filter(isLoaded))) }] : []),
    { id: 'system', label: 'System persona', group: 'system', kind: 'system', tokens: persona },
    ...(await withoutSummaries(() => contextParts(ctx, agent, snap))).map((p, i): Seg => ({ id: `ctx:${p.plugin}:${i}`, label: p.label, group: p.group, kind: kindOf(p.group), tokens: est(p.text), plugin: p.plugin })),
    ...extras.flatMap((e) => e.sources),
    { id: 'history', label: 'Conversation', group: 'conversation', kind: 'chat', tokens: msgs.history },
    ...(msgs.results ? [{ id: 'results', label: 'Tool results', group: 'conversation' as const, kind: 'results' as const, tokens: msgs.results }] : []),
    ...(msgs.attachments ? [{ id: 'attachments', label: 'Attachments', group: 'attachments' as const, kind: 'files' as const, tokens: msgs.attachments }] : []),
    { id: 'latest', label: 'Latest message', group: 'message', kind: 'chat', tokens: msgs.latest },
  ]
  const { sources, estimated } = layout(segs, last?.cacheRead ?? 0, used)
  const prior = extras.map((e) => e.compaction).filter((c) => c).at(-1)
  const window = contextWindow(model)
  return {
    sources, estimated, free: Math.max(0, window - used),
    ...(prior ? { compaction: { ...prior, sources: layout(prior.sources, 0, 0).sources } } : {}),
    breakpoints: [live.length ? 'tools:hot' : '', 'system'].filter(Boolean),
    ...(last ? { lastTurn: { input: last.input ?? 0, output: last.output ?? 0, cacheRead: last.cacheRead, cacheWrite: last.cacheWrite ?? 0 } } : {}),
    deferredTools: snap.deferred,
    model, window, used,
    cachedPct: used ? Math.round(((last?.cacheRead ?? 0) / used) * 100) : 0,
    breakdown: [
      { label: 'System & persona', tokens: persona },
      { label: 'Tools', tokens: tools },
      { label: 'Memory', tokens: mem },
      { label: 'Files & context blocks', tokens: files },
      { label: 'Conversation', tokens: conversation },
    ],
    lastTurnAt: last?.at ?? null,
  }
}
