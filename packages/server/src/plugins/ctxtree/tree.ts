import type { Agent, ContextBlock, ContextSource } from '@boathouse/protocol'
import type { Msg } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { capsOf } from '../../providers/caps.js'
import { chunk } from '../retrieval/chunk.js'

/** Nudge once uncovered text is in this band. Emergency server compaction is much later. */
export const NUDGE_AT = 40_000
export const NUDGE_MAX = 50_000
export const EMERGENCY_AT = 120_000
/** The band moves with the model: a small window (a local model's 32k, a 128k CLI chat) must be folded long before 40k open tokens. */
export const nudgeAt = (window?: number): number => (window ? Math.max(4_000, Math.min(NUDGE_AT, Math.floor(window * 0.15))) : NUDGE_AT)
const SUMMARY_MAX = 20_000

/** An explicit setting wins; unset means on for providers without server-side compaction (everything but Anthropic). */
export const enabled = (ctx: Ctx, agent: Agent): boolean => ctx.settings.get().loop.ctxtree ?? !capsOf(ctx.settings.modelFor(agent)).contextEditing

const est = (s: string) => Math.ceil(s.length / 4)
export const refOf = (i: number) => `m${String(i).padStart(5, '0')}` // ponytail: 5 digits; wider ids if a session passes 99999 messages

interface Block { id: string; tier: number; lo: number; hi: number; children: string[]; summary: string; tokens: number; active: number }

const body = (m: Msg): string => typeof m.content === 'string' ? m.content : (m.content as { type: string; text?: string; name?: string; input?: unknown; content?: unknown }[]).map((b) => b.text ?? (b.name ? `${b.name} ${JSON.stringify(b.input ?? {})}` : typeof b.content === 'string' ? b.content : b.content ? JSON.stringify(b.content) : '')).join('\n')
const toolResult = (m: Msg) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result')
const plainUser = (m: Msg) => m.role === 'user' && !toolResult(m)
const tokens = (msgs: Msg[], lo: number, hi: number) => { let n = 0; for (let i = lo; i <= hi; i++) n += est(body(msgs[i]!)); return n }

function rows(ctx: Ctx, session: string): Block[] {
  const raw = ctx.db.prepare('SELECT id, tier, lo, hi, children, summary, tokens, active FROM ctx_blocks WHERE session=? ORDER BY rowid').all(session) as { id: string; tier: number; lo: number; hi: number; children: string; summary: string; tokens: number; active: number }[]
  return raw.map((r) => ({ ...r, children: JSON.parse(r.children) as string[] }))
}
const active = (blocks: Block[]) => blocks.filter((b) => b.active).sort((a, b) => a.lo - b.lo || a.hi - b.hi)
const covers = (blocks: Block[], i: number) => blocks.some((b) => b.active && b.lo <= i && i <= b.hi)
const firstOpen = (blocks: Block[], n: number) => { for (let i = 0; i < n; i++) if (!covers(blocks, i)) return i; return n }

/** Inclusive ends: the message before each later plain user, so a cut never splits a tool call from its result. */
function cuts(msgs: Msg[], start: number): number[] {
  const out: number[] = []
  for (let i = start + 1; i < msgs.length; i++) if (plainUser(msgs[i]!)) out.push(i - 1)
  return out
}

/** Oldest contiguous active blocks whose summaries have reached the band. */
export function dueBlocks(blocks: Block[], at = NUDGE_AT): Block[] | undefined {
  const run: Block[] = []
  for (const b of active(blocks)) {
    if (run.length && (b.tier !== run[0]!.tier || b.lo !== run[run.length - 1]!.hi + 1)) break
    run.push(b)
  }
  let n = 0
  for (let i = 0; i < run.length; i++) {
    n += run[i]!.tokens
    if (n >= at) return run.slice(0, i + 1)
  }
  return undefined
}

/** Oldest uncovered prefix in the band, ending on a turn boundary and leaving the current turn. */
export function dueMessages(msgs: Msg[], blocks: Block[], at = NUDGE_AT): { lo: number; hi: number } | undefined {
  const lo = firstOpen(blocks, msgs.length)
  if (lo >= msgs.length || !plainUser(msgs[lo]!)) return undefined
  let over: { lo: number; hi: number } | undefined
  for (const hi of cuts(msgs, lo)) {
    const n = tokens(msgs, lo, hi)
    if (n >= at && n <= at + (NUDGE_MAX - NUDGE_AT)) return { lo, hi }
    if (n >= at && !over) over = { lo, hi }
  }
  return over
}

function rangeLabel(blocks: Block[]): string {
  const a = blocks[0]!.id, b = blocks[blocks.length - 1]!.id
  return a === b ? a : `${a}-${b}`
}

/** Prefix of the fold reminder: it moves or vanishes between rounds, so history fingerprints (claude-plan fp) skip text that starts with it. */
export const NUDGE_TAG = '<ctx-nudge/>'

export function nudgeText(msgs: Msg[], blocks: Block[], at = NUDGE_AT): string | undefined {
  const folded = dueBlocks(blocks, at)
  if (folded) {
    const range = rangeLabel(folded)
    return `Summaries ${range} are ready to fold.\nKeep decisions, names, and outcomes. Invent nothing.\nCall the ctx_compress tool (it may be listed as mcp__boathouse__ctx_compress): ctx_compress {ranges: ["${range}"], summary: "<your summary>"}`
  }
  const m = dueMessages(msgs, blocks, at)
  if (!m) return undefined
  const range = `${refOf(m.lo)}-${refOf(m.hi)}`
  return `About ${Math.round(tokens(msgs, m.lo, m.hi) / 1000)}k tokens are ready to fold.\nKeep decisions, names, and outcomes. Invent nothing.\nCall the ctx_compress tool (it may be listed as mcp__boathouse__ctx_compress): ctx_compress {ranges: ["${range}"], summary: "<your summary>"}`
}

/**
 * A folded span: the user turn is only a marker the server writes; the summary is the Bot's own words, so it sits in the assistant turn.
 * In the user role it would carry the owner's authority, and a summary written after reading outside content could carry injected text with it.
 */
const pair = (b: Block): Msg[] => [
  { role: 'user', content: [{ type: 'text', text: `<ctx id="${b.id}" tier="${b.tier}" range="${refOf(b.lo)}-${refOf(b.hi)}"/> (server note: these messages are folded; your own summary of them follows)` }] },
  { role: 'assistant', content: [{ type: 'text', text: `<ctx id="${b.id}">\n${b.summary}\n</ctx>` }] },
]
const tag = (m: Msg, i: number): Msg => {
  const mark = { type: 'text' as const, text: `<m id="${refOf(i)}"/>` }
  if (typeof m.content === 'string') return { ...m, content: [mark, { type: 'text', text: m.content }] }
  return { ...m, content: [mark, ...m.content] }
}

/** Summaries at the head, then uncovered messages. New blocks append; earlier summary messages are not rewritten. */
export function fold(ctx: Ctx, session: string, msgs: Msg[], window?: number): Msg[] {
  const blocks = rows(ctx, session)
  const open: Msg[] = []
  msgs.forEach((m, i) => { if (!covers(blocks, i)) open.push(tag(m, i)) })
  const raw = nudgeText(msgs, blocks, nudgeAt(window))
  const nudge = raw && `${NUDGE_TAG}\n${raw}`
  if (nudge) {
    if (!open.length) open.push({ role: 'user', content: [{ type: 'text', text: nudge }] })
    else {
      const last = open[open.length - 1]!
      const content = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : [...last.content]
      open[open.length - 1] = { ...last, content: [...content, { type: 'text', text: nudge }] }
    }
  }
  return [...active(blocks).flatMap(pair), ...open]
}

export function openTokens(ctx: Ctx, session: string): number {
  const msgs = ctx.msgs.load(session)
  const blocks = rows(ctx, session)
  let n = 0
  for (let i = 0; i < msgs.length; i++) if (!covers(blocks, i)) n += est(body(msgs[i]!))
  return n
}

function parseRanges(ranges: string[]): { kind: 'msg'; lo: number; hi: number } | { kind: 'block'; ids: string[] } {
  if (!ranges.length) throw new Error('ranges is empty')
  if (ranges.every((s) => /^m\d+-m\d+$/.test(s))) {
    const spans = ranges.map((s) => { const m = /^m(\d+)-m(\d+)$/.exec(s)!; return [Number(m[1]), Number(m[2])] as const }).sort((a, b) => a[0] - b[0])
    for (let i = 1; i < spans.length; i++) if (spans[i]![0] !== spans[i - 1]![1] + 1) throw new Error('ranges must be one contiguous span')
    const lo = spans[0]![0], hi = spans[spans.length - 1]![1]
    if (hi < lo) throw new Error('empty range')
    return { kind: 'msg', lo, hi }
  }
  if (ranges.every((s) => /^b\d+(-b\d+)?$/.test(s))) {
    const ids: string[] = []
    for (const s of ranges) {
      const m = /^b(\d+)(?:-b(\d+))?$/.exec(s)!
      const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2])
      if (b < a) throw new Error(`${s} is backwards`)
      for (let i = a; i <= b; i++) ids.push(`b${i}`)
    }
    return { kind: 'block', ids }
  }
  throw new Error('ranges are message ids like m00012-m00040 or block ids like b1-b4')
}

function nextId(ctx: Ctx, session: string): string {
  const r = ctx.db.prepare('SELECT id FROM ctx_blocks WHERE session=? ORDER BY rowid DESC LIMIT 1').get(session) as { id: string } | undefined
  return `b${r ? Number(/^b(\d+)$/.exec(r.id)?.[1] ?? 0) + 1 : 1}`
}

function saved(ctx: Ctx, session: string, id: string, tier: number, lo: number, hi: number): string {
  const note = tier === 2 ? '\nCall memory_note for anything in this summary worth keeping permanently.' : ''
  return `${id} saved (tier ${tier}, ${refOf(lo)}-${refOf(hi)}).${note}`
}

export function compress(ctx: Ctx, session: string, ranges: string[], summary: string): string {
  const text = summary.trim()
  if (!text) throw new Error('summary is empty')
  if (text.length > SUMMARY_MAX) throw new Error(`summary is ${text.length} chars, limit ${SUMMARY_MAX}`)
  const msgs = ctx.msgs.load(session)
  const blocks = rows(ctx, session)
  const span = parseRanges(ranges)
  const id = nextId(ctx, session)
  const put = (tier: number, lo: number, hi: number, children: string[]) => {
    ctx.db.transaction(() => {
      ctx.db.prepare('INSERT INTO ctx_blocks(id, session, tier, lo, hi, children, summary, tokens, active) VALUES (?,?,?,?,?,?,?,?,1)').run(id, session, tier, lo, hi, JSON.stringify(children), text, est(text))
      for (const c of children) ctx.db.prepare('UPDATE ctx_blocks SET active=0 WHERE session=? AND id=?').run(session, c)
    })()
    return saved(ctx, session, id, tier, lo, hi)
  }
  if (span.kind === 'block') {
    const head = active(blocks).slice(0, span.ids.length)
    if (head.map((b) => b.id).join() !== span.ids.join()) {
      const due = dueBlocks(blocks)
      throw new Error(due ? `Wrong blocks. Next is ${rangeLabel(due)}.` : `Wrong blocks. Start at ${active(blocks)[0]?.id ?? 'the oldest summary'}.`)
    }
    for (let i = 1; i < head.length; i++) if (head[i]!.tier !== head[0]!.tier || head[i]!.lo !== head[i - 1]!.hi + 1) throw new Error('blocks must be one contiguous tier')
    return put(head[0]!.tier + 1, head[0]!.lo, head[head.length - 1]!.hi, head.map((b) => b.id))
  }
  const folded = dueBlocks(blocks)
  if (folded) throw new Error(`Fold summaries first: ${rangeLabel(folded)}`)
  const lo = firstOpen(blocks, msgs.length)
  if (lo >= msgs.length) throw new Error('Nothing left to compress.')
  if (span.lo !== lo) throw new Error(`Wrong range. Start at ${refOf(lo)}.`)
  if (!cuts(msgs, lo).includes(span.hi)) throw new Error(`End on a turn boundary before the current turn. The range must finish at one of: ${cuts(msgs, lo).map((h) => refOf(h)).join(', ') || 'none yet'}.`)
  return put(1, span.lo, span.hi, [])
}

export function expand(ctx: Ctx, session: string, blockId: string): string {
  const blocks = rows(ctx, session)
  const b = blocks.find((x) => x.id === blockId)
  if (!b) throw new Error(`No block ${blockId}.`)
  if (!b.active) {
    const parent = blocks.find((p) => p.children.includes(blockId))
    throw new Error(parent ? `${blockId} is inside ${parent.id}. Expand ${parent.id}.` : `${blockId} is not in context.`)
  }
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE ctx_blocks SET active=0 WHERE session=? AND id=?').run(session, blockId)
    for (const c of b.children) ctx.db.prepare('UPDATE ctx_blocks SET active=1 WHERE session=? AND id=?').run(session, c)
  })()
  return b.children.length ? `${blockId} opened into ${b.children.join(', ')}.` : `${blockId} opened. Messages ${refOf(b.lo)}-${refOf(b.hi)} are in context again.`
}

/** Summaries, then the full transcript (raw messages are never dropped) cut with the transcript chunker. */
export function search(ctx: Ctx, session: string, query: string): string {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) throw new Error('query is empty')
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w))
  const out: string[] = []
  for (const b of rows(ctx, session)) if (hit(b.summary)) out.push(`${b.id} ${b.summary.replace(/\s+/g, ' ').slice(0, 240)}`)
  const lines = ctx.msgs.load(session).map((m, i) => `${refOf(i)} ${body(m)}`).join('\n')
  // ponytail: one scan of this session; a retrieval index if search shows up in traces
  for (const c of chunk('transcript', session, lines)) {
    if (!hit(c.text)) continue
    out.push(`${/^m\d+/.exec(c.text)?.[0] ?? 'transcript'} ${c.text.replace(/\s+/g, ' ').slice(0, 240)}`)
  }
  return out.length ? out.slice(0, 20).join('\n') : 'No match.'
}

type Raw = Omit<ContextSource, 'cachedTokens'>
const turnsBetween = (msgs: Msg[], lo: number, hi: number) => {
  let n = 0
  for (let i = lo; i <= hi && i < msgs.length; i++) if (plainUser(msgs[i]!)) n++
  return n
}
function spanSources(msgs: Msg[], lo: number, hi: number): Raw[] {
  let chat = 0, results = 0
  for (let i = lo; i <= hi && i < msgs.length; i++) {
    const n = est(body(msgs[i]!))
    if (toolResult(msgs[i]!)) results += n
    else chat += n
  }
  const out: Raw[] = []
  if (chat) out.push({ id: 'before:chat', label: 'Conversation', group: 'conversation', kind: 'chat', tokens: chat })
  if (results) out.push({ id: 'before:results', label: 'Tool results', group: 'conversation', kind: 'results', tokens: results })
  return out
}

/** Active summary tiles, plus the sources from just before the newest compaction. Undefined when the tree is off or empty. */
export function panelSources(ctx: Ctx, agent: Agent, session: string): { sources: Raw[]; cover(index: number): boolean; compaction: { turns: number; before: number; after: number; sources: Raw[] } } | undefined {
  if (!enabled(ctx, agent)) return undefined
  const blocks = rows(ctx, session)
  const live = active(blocks)
  if (!live.length) return undefined
  const msgs = ctx.msgs.load(session)
  const sources: Raw[] = live.map((b) => ({ id: `summary:${b.id}`, label: `Summary ${b.id}`, group: 'conversation', kind: 'summary', tokens: b.tokens, blockId: b.id, plugin: 'ctxtree' }))
  const last = [...blocks].reverse().find((b) => b.active)!
  const kids = last.children.flatMap((id) => { const c = blocks.find((b) => b.id === id); return c ? [c] : [] })
  const beforeSources = kids.length
    ? kids.map((b): Raw => ({ id: `before:${b.id}`, label: `Summary ${b.id}`, group: 'conversation', kind: 'summary', tokens: b.tokens, blockId: b.id }))
    : spanSources(msgs, last.lo, last.hi)
  return {
    sources,
    cover: (i) => covers(blocks, i),
    compaction: { turns: turnsBetween(msgs, last.lo, last.hi), before: beforeSources.reduce((n, s) => n + s.tokens, 0), after: last.tokens, sources: beforeSources },
  }
}

const TEXT_CAP = 800 // ponytail: a peek of the folded messages; raise it if the branch view needs the whole span
/** What ctx_expand would open. Does not change the tree. */
export function branch(ctx: Ctx, session: string, blockId: string): ContextBlock | undefined {
  const blocks = rows(ctx, session)
  const b = blocks.find((x) => x.id === blockId)
  if (!b) return undefined
  const children = b.children.flatMap((id) => { const c = blocks.find((x) => x.id === id); return c ? [{ id: c.id, summary: c.summary, tokens: c.tokens }] : [] })
  const text = children.length ? '' : ctx.msgs.load(session).slice(b.lo, b.hi + 1).map((m) => body(m)).join('\n').slice(0, TEXT_CAP)
  return { id: b.id, summary: b.summary, range: `${refOf(b.lo)}-${refOf(b.hi)}`, tokens: b.tokens, text, children }
}

export function asRanges(v: unknown): string[] {
  if (typeof v === 'string') return [v.trim()]
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.map((s) => s.trim())
  throw new Error('ranges must be a list of ids like m00012-m00040 or b1-b4')
}
