import type { Agent, CompareEstimate, CompareSide, ComparePane, CompareView, Entry } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { normModel } from '../../providers/models.js'
import { estimateUsd, isPriced } from '../../usage.js'
import { HttpError, uid } from '../../util.js'
import { patch, push, ensure, store, titleFrom, type CompareMeta, type Thread } from './threads.js'

/** Send one prompt to two chats at once and look at both answers. Both chats are read-only (see `chatPolicy`) until one is kept. */
export type Side = CompareSide
export const MAX_PROMPT = 20_000
type Pane = ComparePane
type Estimate = CompareEstimate

const NOTE = 'This chat is one half of a side-by-side comparison, so it is read-only: you can look things up and read, but nothing can be changed, written, run or sent. Answer from what you can read. If the request needs a change, say what you would do instead of trying it.'

const bot = (ctx: Ctx, id: string): Agent => {
  const a = ctx.agents.get(id)
  if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  if (a.archived) throw new HttpError(400, `${a.name} is archived`)
  return a
}
const modelOf = (ctx: Ctx, a: Agent, s: Side): string => (s.model ? normModel(s.model) : ctx.settings.modelFor(a))
function check(ctx: Ctx, left: Side, right: Side): [Agent, Agent] {
  const a = bot(ctx, left.agentId), b = bot(ctx, right.agentId)
  if (a.id === b.id && modelOf(ctx, a, left) === modelOf(ctx, b, right)) throw new HttpError(400, 'Pick two different Bots, or two different models')
  return [a, b]
}

/** The per-chat policy the loop asks for: both halves read-only until kept; the pinned model stays with the kept one. */
export function policy(ctx: Ctx, sessionId: string): { readOnly?: boolean; model?: string } | undefined {
  const c = store(ctx).get(sessionId)?.compare
  return c ? { ...(c.kept ? {} : { readOnly: true }), ...(c.model ? { model: c.model } : {}) } : undefined
}
/** Tells the model why its tools are missing, on each owner turn of a half. */
export const note = (ctx: Ctx, agent: Agent): { note: string } | undefined => {
  const c = store(ctx).get(agent.currentSessionId)?.compare
  return c && !c.kept ? { note: NOTE } : undefined
}

// A guess, so the owner sees the doubling before it happens: what this Bot's recent turns on this model averaged, else a middling turn. A read-only turn is one to three model calls.
const DEFAULT_TOKENS = { input: 8000, output: 800 }
const CALLS = 2
export function estimate(ctx: Ctx, left: Side, right: Side): Estimate {
  const [a, b] = check(ctx, left, right)
  let seen = 0
  const sides = ([[a, left], [b, right]] as const).map(([agent, s]) => {
    const model = modelOf(ctx, agent, s)
    const h = ctx.db.prepare("SELECT COUNT(*) AS n, AVG(input + cache_read + cache_write) AS i, AVG(output) AS o FROM (SELECT input, cache_read, cache_write, output FROM usage_calls WHERE agent_id=? AND model=? AND source='user' ORDER BY at DESC LIMIT 20)").get(agent.id, model) as { n: number; i: number | null; o: number | null }
    seen += h.n
    const t = h.n ? { input: h.i ?? DEFAULT_TOKENS.input, output: h.o ?? DEFAULT_TOKENS.output } : DEFAULT_TOKENS
    const usd = isPriced(model) ? estimateUsd(model, { ...t, cacheRead: 0, cacheWrite: 0, serverTools: 0 }) * CALLS : null
    return { model, usd }
  })
  const totalUsd = sides.every((x) => x.usd !== null) ? sides.reduce((n, x) => n + x.usd!, 0) : null
  return { sides, totalUsd, basis: seen ? 'Based on recent turns, about two model calls each, at API prices' : 'A rough guess, about two model calls each, at API prices' }
}

/** Both chats, then one send each. Returns the group. */
export async function start(ctx: Ctx, o: { prompt: string; left: Side; right: Side; messageId?: string }): Promise<CompareView> {
  const prompt = o.prompt.trim()
  if (!prompt) throw new HttpError(400, 'Write a prompt first')
  if (prompt.length > MAX_PROMPT) throw new HttpError(400, 'That prompt is too long to send to two')
  const [a, b] = check(ctx, o.left, o.right)
  const id = uid(), base = o.messageId ?? id, at = Date.now()
  const sent: Thread[] = []
  for (const [side, agent, s] of [['a', a, o.left], ['b', b, o.right]] as const) {
    const sid = uid()
    const cur = ctx.agents.switchTo(agent.id, sid) // a fresh chat in its own right: the owner's other chats are untouched
    // The pin is the Bot's own model too when none was picked: a later change of the Bot's default must not change a half mid-compare.
    const meta: CompareMeta = { id, side, model: modelOf(ctx, agent, s) }
    const row = ensure(ctx, cur, sid, at)
    sent.push(store(ctx).put({ ...row, title: titleFrom(prompt), compare: meta }))
    push(ctx, agent.id)
    await ctx.loop.sendPrompt({ agentId: agent.id, messageId: `${base}:${side}`, text: prompt })
  }
  return view(ctx, id)
}

const halves = (ctx: Ctx, id: string): Thread[] => store(ctx).list().filter((t) => t.compare?.id === id).sort((x, y) => x.compare!.side.localeCompare(y.compare!.side))

function pane(ctx: Ctx, t: Thread): Pane {
  const agent = ctx.agents.get(t.agentId)
  const load = ctx.loop.chatLoad(t.agentId)
  const running = load.running.includes(t.id) || load.queued.includes(t.id)
  const rows = ctx.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind='assistant_text' ORDER BY seq").all(t.agentId, t.id) as { data: string }[]
  const reply = rows.map((r) => (JSON.parse(r.data) as Entry).body).flatMap((b) => (b.kind === 'assistant_text' && !b.held ? [b.text] : [])).join('\n\n').trim()
  const u = ctx.db.prepare('SELECT COALESCE(SUM(usd),0) AS usd, COALESCE(SUM(input+cache_read+cache_write),0) AS i, COALESCE(SUM(output),0) AS o FROM usage_calls WHERE session_id=?').get(t.id) as { usd: number; i: number; o: number }
  const model = t.compare!.model ?? ''
  const waiting = (ctx.db.prepare("SELECT 1 FROM entries WHERE agent_id=? AND session_id=? AND kind='approval' AND json_extract(data,'$.body.status')='pending' LIMIT 1").get(t.agentId, t.id)) !== undefined
  return {
    side: t.compare!.side, threadId: t.id, agentId: t.agentId, agentName: agent?.name ?? 'Bot', model,
    phase: waiting ? 'needs' : running ? (reply ? 'working' : 'thinking') : 'ready',
    archived: !!t.archived, kept: !!t.compare!.kept, startedAt: t.createdAt, endedAt: running ? null : Math.max(t.lastActivityAt, t.createdAt),
    usd: u.usd, priced: isPriced(model) && u.usd > 0, tokens: { input: u.i, output: u.o }, words: reply ? reply.split(/\s+/).length : 0, reply,
  }
}

export function view(ctx: Ctx, id: string): CompareView {
  const ts = halves(ctx, id)
  if (!ts.length) throw new HttpError(404, 'No such compare')
  const first = ctx.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind='user_message' ORDER BY seq LIMIT 1").get(ts[0]!.agentId, ts[0]!.id) as { data: string } | undefined
  const b = first && (JSON.parse(first.data) as Entry).body
  return { id, prompt: b && b.kind === 'user_message' ? b.text : ts[0]!.title, createdAt: Math.min(...ts.map((t) => t.createdAt)), keptThreadId: ts.find((t) => t.compare!.kept)?.id ?? null, panes: ts.map((t) => pane(ctx, t)) }
}

const pair = (ctx: Ctx, id: string, threadId: string): { mine: Thread; other: Thread } => {
  const ts = halves(ctx, id)
  const mine = ts.find((t) => t.id === threadId), other = ts.find((t) => t.id !== threadId)
  if (!mine || !other) throw new HttpError(404, 'No such compare')
  return { mine, other }
}

/** Keep one half: the other is stopped and archived (Undo brings it back). The kept chat is an ordinary chat from now on. */
export function keep(ctx: Ctx, id: string, threadId: string): CompareView {
  const { mine, other } = pair(ctx, id, threadId)
  if (mine.compare!.kept) return view(ctx, id)
  if (other.compare!.kept) throw new HttpError(409, 'The other answer was kept. Undo that first.')
  store(ctx).put({ ...other, compare: { ...other.compare!, dropped: true } }) // before the stop: a late partial reply must not un-archive it
  ctx.loop.interrupt(other.agentId, undefined, other.id)
  patch(ctx, other.agentId, other.id, { archived: true })
  store(ctx).put({ ...store(ctx).get(mine.id)!, archived: undefined, compare: { ...mine.compare!, kept: true } })
  push(ctx, mine.agentId)
  return view(ctx, id)
}

/** Undo a Keep: the archived half is back and both are read-only again. What the stopped one had written stays as it was. */
export function undo(ctx: Ctx, id: string): CompareView {
  const ts = halves(ctx, id)
  const kept = ts.find((t) => t.compare!.kept)
  if (!kept) return view(ctx, id)
  store(ctx).put({ ...kept, compare: { ...kept.compare!, kept: false } })
  for (const t of ts) if (t.compare!.dropped) { store(ctx).put({ ...store(ctx).get(t.id)!, archived: undefined, compare: { ...t.compare!, dropped: false } }); push(ctx, t.agentId) }
  push(ctx, kept.agentId)
  return view(ctx, id)
}
