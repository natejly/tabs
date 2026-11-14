import type { Agent, Entry, ThreadInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError, uid } from '../../util.js'

/** One conversation of a Bot. `id` is the session id its transcript entries carry (`Agent.currentSessionId`). */
export interface Thread {
  id: string
  agentId: string
  /** '' until the first owner message names it. */
  title: string
  createdAt: number
  lastActivityAt: number
  /** Last reply (or approval card) that wanted the owner's eyes. */
  lastReplyAt: number
  /** When the owner last had this thread open. */
  seenAt: number
  archived?: boolean
  /** Plain-text excerpt of the latest owner or Bot message (see excerpt). */
  lastMessage?: string
  pinned?: boolean
  /** Position the owner gave it in the tab order; unset sorts after every placed thread, by creation. */
  order?: number
  /** The Bot's Main chat: where a message from another Bot lands (see mainThread). */
  main?: boolean
  /** Set on the two threads of a compare (see compare.ts). */
  compare?: CompareMeta
}
/** `id` links the two threads; `model` pins every turn of this thread to it; `kept` lifts the read-only hold; `dropped` marks the archived loser (a late reply must not bring it back). */
export interface CompareMeta { id: string; side: 'a' | 'b'; model?: string; kept?: boolean; dropped?: boolean }

export const COLL = 'bot_threads'
export const MAX_TITLE = 40
export const store = (ctx: Ctx) => ctx.store<Thread>(COLL)
const plain = (sid: string) => !sid.includes('~') // side turns use `<sid>~p..`

export const MAX_EXCERPT = 140
/** One plain line of a message for previews: markdown marks and links stripped, secrets redacted, at most 140 chars. */
export const excerpt = (text: string): string => {
  const t = redactSecrets(text).replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_#>~]+/g, '').replace(/\s+/g, ' ').trim()
  return t.length > MAX_EXCERPT ? `${t.slice(0, MAX_EXCERPT - 1).trimEnd()}…` : t
}

/** Approval cards waiting on the owner, by entry id -> thread. Kept from the entry stream (a card's status update arrives as an entry too). */
const waiting = new CtxWeakMap<Map<string, string>>()
const UNPLACED = 1e13 // beats any index; + createdAt keeps unplaced threads in creation order

export const titleFrom = (text: string): string => {
  const t = redactSecrets(text).replace(/\s+/g, ' ').trim()
  return t.length > MAX_TITLE ? `${t.slice(0, MAX_TITLE - 1).trimEnd()}…` : t
}

/** The row for a Bot's open chat, created when missing (a fresh chat from anywhere: the sidebar, a slash command). */
export function ensure(ctx: Ctx, agent: Agent, sid = agent.currentSessionId, at = Date.now()): Thread {
  const s = store(ctx)
  return s.get(sid) ?? s.put({ id: sid, agentId: agent.id, title: '', createdAt: at, lastActivityAt: at, lastReplyAt: 0, seenAt: at })
}

/** The Bot's Main chat: the flagged thread, else its oldest open (non-archived) one, which then gets the flag. undefined when it has no thread rows. */
export function mainThread(ctx: Ctx, agent: Agent): Thread | undefined {
  const s = store(ctx)
  if (!s.list(agent.id).length) ensure(ctx, agent)
  const all = s.list(agent.id)
  const cur = all.find((t) => t.main && !t.archived)
  if (cur) return cur
  const first = all.filter((t) => !t.archived && !t.compare).sort((a, b) => a.createdAt - b.createdAt)[0]
  if (!first) return undefined
  for (const t of all) if (t.main) s.put({ ...t, main: undefined })
  return s.put({ ...first, main: true })
}

export function view(ctx: Ctx, agent: Agent): ThreadInfo[] {
  ensure(ctx, agent)
  mainThread(ctx, agent)
  const load = ctx.loop.chatLoad(agent.id)
  const asking = new Set(waiting.get(ctx)?.values())
  return store(ctx).list(agent.id).sort((a, b) => a.createdAt - b.createdAt).map((t): ThreadInfo => ({
    id: t.id, agentId: t.agentId, title: t.title, createdAt: t.createdAt, lastActivityAt: t.lastActivityAt, archived: !!t.archived,
    approval: asking.has(t.id), lastMessage: t.lastMessage ?? '', pinned: !!t.pinned, ...(t.main ? { main: true } : {}), order: t.order ?? UNPLACED + t.createdAt,
    ...(t.compare?.kept && t.compare.model ? { model: t.compare.model } : {}), ...(t.compare ? { compare: { id: t.compare.id, side: t.compare.side, kept: !!t.compare.kept } } : {}), unread: t.id !== agent.currentSessionId && t.lastReplyAt > t.seenAt,
    state: load.running.includes(t.id) ? 'working' : load.queued.includes(t.id) ? 'queued' : 'idle',
  }))
}

/** Tell clients the list changed (only when it did). */
const sent = new CtxWeakMap<Map<string, string>>()
export function push(ctx: Ctx, agentId: string): void {
  const agent = ctx.agents.get(agentId)
  if (!agent || agent.kind !== 'bot') return
  const threads = view(ctx, agent), key = JSON.stringify(threads)
  const m = sent.get(ctx) ?? new Map<string, string>()
  sent.set(ctx, m)
  if (m.get(agentId) === key) return
  m.set(agentId, key)
  ctx.hub.publish('threads', { agentId, threads })
}

/** An empty thread (no owner message, nothing the Bot said) is not worth a tab once the owner has left it. */
const prune = (ctx: Ctx, sid: string): void => {
  const t = store(ctx).get(sid)
  if (t && !t.title && !t.lastReplyAt && !t.compare) store(ctx).del(sid)
}

const lastOpen = new CtxWeakMap<Map<string, string>>()
/** The Bot's open chat may have changed (switch, New chat, sidebar): settle the rows. */
export function onAgent(ctx: Ctx, agent: Agent): void {
  if (agent.kind !== 'bot') return
  const m = lastOpen.get(ctx) ?? new Map<string, string>()
  lastOpen.set(ctx, m)
  const prev = m.get(agent.id), cur = agent.currentSessionId
  if (prev && prev !== cur) {
    const p = store(ctx).get(prev)
    if (p) store(ctx).put({ ...p, seenAt: Date.now() }) // it was being read until now
    prune(ctx, prev)
  }
  m.set(agent.id, cur)
  const t = ensure(ctx, agent)
  if (prev !== cur) store(ctx).put({ ...t, seenAt: Date.now() })
  push(ctx, agent.id)
}

export function onEntry(ctx: Ctx, e: Entry): void {
  const b = e.body
  if (b.kind === 'approval' && plain(e.sessionId)) { // waiting-for-approval state: pending adds, any settled status removes
    const w = waiting.get(ctx) ?? new Map<string, string>()
    waiting.set(ctx, w)
    if (b.status === 'pending' ? w.get(e.entryId) !== e.sessionId : w.has(e.entryId)) { b.status === 'pending' ? w.set(e.entryId, e.sessionId) : w.delete(e.entryId); push(ctx, e.agentId) }
  }
  const owner = b.kind === 'user_message' && b.initiator === 'user'
  const reply = (b.kind === 'assistant_text' && !b.streaming && !b.held) || (b.kind === 'approval' && b.status === 'pending')
  if ((!owner && !reply) || !plain(e.sessionId)) return
  const agent = ctx.agents.get(e.agentId)
  if (!agent || agent.kind !== 'bot') return
  const s = store(ctx)
  const t = s.get(e.sessionId) ?? (owner || e.sessionId === agent.currentSessionId ? ensure(ctx, agent, e.sessionId, e.createdAt) : undefined)
  if (!t) return
  const next: Thread = { ...t, lastActivityAt: Math.max(t.lastActivityAt, e.createdAt) }
  if (b.kind === 'user_message' || b.kind === 'assistant_text') { const x = excerpt(b.text); if (x) next.lastMessage = x }
  const naming = owner && !t.title && b.kind === 'user_message'
  if (naming) next.title = titleFrom(b.text)
  if (reply) next.lastReplyAt = e.createdAt
  if (reply && t.archived && !t.compare?.dropped) next.archived = undefined // a closed thread that keeps running (⌘W) comes back as a tab when it answers or wants an approval
  if (e.sessionId === agent.currentSessionId) next.seenAt = Math.max(t.seenAt, e.createdAt) // read as it lands
  s.put(next)
  push(ctx, e.agentId)
  if (naming && b.kind === 'user_message' && next.title) void autoTitle(ctx, agent, next.id, next.title, b.text)
}

const SCHEMA = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false }
const SYSTEM = 'You name chat threads. Given the owner\'s first message, reply with a title of 2 to 5 words in sentence case: no quotes, no trailing punctuation, no emoji. Name the topic, do not answer the message.'
/** One-line cleanup of the model's title; '' when nothing usable is left. */
export const cleanTitle = (x: unknown): string => (typeof x === 'string' ? x : '').replace(/\s+/g, ' ').replace(/^["'`“”‘’\s]+|["'`“”‘’\s.!?:;,]+$/g, '').slice(0, MAX_TITLE)

/** The small model renames a thread once, after the instant placeholder. An owner rename (or any other change) wins: it only replaces the placeholder it was asked about. Failures keep the placeholder. */
export async function autoTitle(ctx: Ctx, agent: Agent, tid: string, placeholder: string, text: string): Promise<void> {
  if (offline() || ctx.settings.get().halted) return
  try {
    const user = redactSecrets(text).slice(0, 1000)
    const r = (await ctx.claude.review({ model: ctx.settings.lowModel(agent), system: SYSTEM, user, schema: SCHEMA, agentId: agent.id, sessionId: tid, source: 'thread-title', signal: AbortSignal.timeout(15_000) })) as { title?: unknown }
    const title = cleanTitle(r?.title)
    const t = store(ctx).get(tid)
    if (!title || !t || t.title !== placeholder) return
    store(ctx).put({ ...t, title })
    push(ctx, agent.id)
  } catch { /* the placeholder stays */ }
}

const bot = (ctx: Ctx, id: string): Agent => {
  const a = ctx.agents.get(id)
  if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  return a
}
const mine = (ctx: Ctx, agent: Agent, tid: string): Thread => {
  const t = store(ctx).get(tid)
  if (!t || t.agentId !== agent.id) throw new HttpError(404, 'No such thread')
  return t
}
const info = (ctx: Ctx, agent: Agent, tid: string): ThreadInfo => view(ctx, agent).find((t) => t.id === tid)!

/** A new thread, opened. When the open one is still empty it is reused: no pile of blank tabs. */
export function create(ctx: Ctx, agentId: string): ThreadInfo {
  const agent = bot(ctx, agentId)
  const cur = ensure(ctx, agent)
  if (cur.title || cur.lastReplyAt) {
    const a = ctx.agents.switchTo(agentId, uid()) // onAgent adds the row
    return info(ctx, a, a.currentSessionId)
  }
  return info(ctx, agent, cur.id)
}

export function open(ctx: Ctx, agentId: string, tid: string): ThreadInfo {
  const agent = bot(ctx, agentId)
  const t = mine(ctx, agent, tid)
  if (t.archived) store(ctx).put({ ...t, archived: false }) // opening an archived thread brings its tab back
  const a = ctx.agents.switchTo(agentId, tid)
  push(ctx, agentId)
  return info(ctx, a, tid)
}

export function patch(ctx: Ctx, agentId: string, tid: string, p: { title?: string; archived?: boolean; pinned?: boolean; /** '' drops the model a kept compare thread stays on. */ model?: '' }): ThreadInfo {
  const agent = bot(ctx, agentId)
  const t = mine(ctx, agent, tid)
  if (p.archived && mainThread(ctx, agent)?.id === tid) throw new HttpError(400, "The Main chat can't be archived")
  const next = { ...t }
  if (p.title !== undefined) next.title = p.title.replace(/\s+/g, ' ').trim().slice(0, 80) // the owner's name stands; auto-titling only fills an empty one
  if (p.archived !== undefined) next.archived = p.archived || undefined
  if (p.pinned !== undefined) next.pinned = p.pinned || undefined
  if (p.model === '' && t.compare?.kept) next.compare = { ...t.compare, model: undefined }
  store(ctx).put(next)
  // Archiving the open thread leaves nothing open: move to a fresh one.
  if (p.archived && tid === agent.currentSessionId) { ctx.agents.switchTo(agentId, uid()) }
  push(ctx, agentId)
  return info(ctx, ctx.agents.get(agentId)!, tid)
}

/** The thread an entry (an approval or card a notification points at) lives in; undefined when it is unknown or in no thread of this Bot. Side turns (`<tid>~..`) belong to their thread. */
export function threadOfEntry(ctx: Ctx, agentId: string, entryId: string): string | undefined {
  const agent = bot(ctx, agentId)
  const row = ctx.db.prepare('SELECT session_id AS sid FROM entries WHERE agent_id=? AND entry_id=?').get(agent.id, entryId) as { sid: string } | undefined
  const sid = row?.sid.split('~')[0]
  return sid && store(ctx).get(sid)?.agentId === agent.id ? sid : undefined
}

/** The owner's tab order: `ids` (this Bot's threads) take positions 1..n in that order; unlisted threads keep theirs. */
export function reorder(ctx: Ctx, agentId: string, ids: string[]): void {
  const agent = bot(ctx, agentId)
  ids.forEach((id, i) => { const t = store(ctx).get(id); if (t && t.agentId === agent.id) store(ctx).put({ ...t, order: i + 1 }) })
  push(ctx, agentId)
}

/** Delete a thread and its transcript (side turns `<tid>~..` included). The open one is replaced by the newest other thread, else a fresh chat. */
export function remove(ctx: Ctx, agentId: string, tid: string): void {
  const agent = bot(ctx, agentId)
  mine(ctx, agent, tid)
  if (mainThread(ctx, agent)?.id === tid) throw new HttpError(400, "The Main chat can't be deleted")
  const live = view(ctx, agent).find((t) => t.id === tid)
  if (live && live.state !== 'idle') throw new HttpError(409, 'This thread is still running. Stop it first.')
  if (tid === agent.currentSessionId) {
    const next = store(ctx).list(agentId).filter((t) => t.id !== tid && !t.archived).sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
    ctx.agents.switchTo(agentId, next?.id ?? uid())
  }
  ctx.db.prepare("DELETE FROM entries WHERE agent_id=? AND (session_id=? OR session_id LIKE ? ESCAPE '\\')").run(agentId, tid, `${tid.replace(/[\\%_]/g, '\\$&')}~%`)
  store(ctx).del(tid)
  for (const [k, v] of waiting.get(ctx) ?? []) if (v === tid) waiting.get(ctx)!.delete(k)
  push(ctx, agentId)
}

/** Boot, once: every past chat with an owner message becomes a thread (the newest 100 per Bot). */
export function backfill(ctx: Ctx): void {
  const s = store(ctx)
  for (const agent of ctx.agents.list()) {
    if (agent.kind !== 'bot') continue
    const own = "kind='user_message' AND json_extract(data,'$.body.initiator')='user'"
    const rows = ctx.db.prepare(`SELECT session_id AS sid FROM entries WHERE agent_id=? AND ${own} GROUP BY session_id ORDER BY MAX(seq) DESC LIMIT 100`).all(agent.id) as { sid: string }[]
    for (const { sid } of rows) {
      if (!plain(sid) || s.get(sid)) continue
      const first = ctx.db.prepare(`SELECT data FROM entries WHERE agent_id=? AND session_id=? AND ${own} ORDER BY seq LIMIT 1`).get(agent.id, sid) as { data: string } | undefined
      const f = first && (JSON.parse(first.data) as Entry)
      if (!f || f.body.kind !== 'user_message') continue
      const last = (ctx.db.prepare("SELECT MAX(json_extract(data,'$.createdAt')) AS t FROM entries WHERE agent_id=? AND session_id=? AND kind IN ('user_message','assistant_text')").get(agent.id, sid) as { t: number | null }).t ?? f.createdAt
      s.put({ id: sid, agentId: agent.id, title: titleFrom(f.body.text), createdAt: f.createdAt, lastActivityAt: last, lastReplyAt: 0, seenAt: last })
    }
  }
}

/** Boot, once: the preview line of threads that predate it. */
export function backfillLastMessage(ctx: Ctx): void {
  const s = store(ctx)
  for (const t of s.list()) {
    const r = ctx.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind IN ('user_message','assistant_text') AND json_extract(data,'$.body.streaming') IS NOT 1 ORDER BY seq DESC LIMIT 1").get(t.agentId, t.id) as { data: string } | undefined
    const b = r && (JSON.parse(r.data) as Entry).body
    const x = b && (b.kind === 'user_message' || b.kind === 'assistant_text') ? excerpt(b.text) : ''
    if (x) s.put({ ...t, lastMessage: x })
  }
}
