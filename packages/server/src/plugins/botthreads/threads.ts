import { hasHiddenTag, normalizeTags, parseHiddenTags, type Agent, type Entry, type ThreadInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvSet } from '../../db.js'
import { clearCheckpoint, clearLedger } from '../../checkpoint.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError, errMsg } from '../../util.js'
import { log } from '../../log.js'

/**
 * One conversation a Bot has had. A Bot has exactly one live chat, its Main chat (`main`, always `Agent.currentSessionId`); the other rows are
 * old threads from before that rule: read-only history, found through search and the Past threads list. `id` is the session id its transcript entries carry.
 */
export interface Thread {
  id: string
  agentId: string
  /** Set by an old thread's first owner message; '' on the Main chat until then. */
  title: string
  createdAt: number
  lastActivityAt: number
  /** Plain-text excerpt of the latest owner or Bot message (see excerpt). */
  lastMessage?: string
  /** The Bot's Main chat (see mainThread). */
  main?: boolean
  /** Free-text tags the owner set from the thread menu (protocol threadTags.ts). */
  tags?: string[]
  // Rows from before one-chat-per-Bot may still carry lastReplyAt, seenAt, archived, pinned, order and compare: never read.
}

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

export const titleFrom = (text: string): string => {
  const t = redactSecrets(text).replace(/\s+/g, ' ').trim()
  return t.length > MAX_TITLE ? `${t.slice(0, MAX_TITLE - 1).trimEnd()}…` : t
}

/** Approval cards waiting on the owner, by entry id -> thread. Kept from the entry stream (a card's status update arrives as an entry too). */
const waiting = new CtxWeakMap<Map<string, string>>()

/** The row for a Bot's open chat, created when missing. */
export function ensure(ctx: Ctx, agent: Agent, sid = agent.currentSessionId, at = Date.now()): Thread {
  const s = store(ctx)
  return s.get(sid) ?? s.put({ id: sid, agentId: agent.id, title: '', createdAt: at, lastActivityAt: at })
}

/** The Bot's Main chat: the flagged thread, else its oldest one, which then gets the flag. */
export function mainThread(ctx: Ctx, agent: Agent): Thread {
  const s = store(ctx)
  if (!s.list(agent.id).length) ensure(ctx, agent)
  const all = s.list(agent.id)
  const cur = all.find((t) => t.main)
  if (cur) return cur
  const open = all.filter((t) => !(t as { archived?: boolean }).archived) // rows from before may carry the old archived flag
  const first = [...(open.length ? open : all)].sort((a, b) => a.createdAt - b.createdAt)[0]!
  return s.put({ ...first, main: true })
}

export function view(ctx: Ctx, agent: Agent): ThreadInfo[] {
  ensure(ctx, agent)
  mainThread(ctx, agent)
  const load = ctx.loop.chatLoad(agent.id)
  const asking = new Set(waiting.get(ctx)?.values())
  const hidden = ctx.settings.pluginSetting('claude-code', 'hideTaggedThreads') === true ? parseHiddenTags(ctx.settings.pluginSetting('claude-code', 'hiddenThreadTags')) : []
  // The Main chat is the Bot's one live chat: tagging it never hides it. Old threads carrying a hidden tag leave the list for every client.
  return store(ctx).list(agent.id).filter((t) => t.main || !hasHiddenTag(t.tags, hidden)).sort((a, b) => a.createdAt - b.createdAt).map((t): ThreadInfo => ({
    id: t.id, agentId: t.agentId, title: t.title, createdAt: t.createdAt, lastActivityAt: t.lastActivityAt,
    approval: asking.has(t.id), lastMessage: t.lastMessage ?? '', ...(t.main ? { main: true } : {}), ...(t.tags?.length ? { tags: t.tags } : {}),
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

/** Settle one Bot onto its one chat: its open session is its Main chat. Bots that were last on a side thread move back; the thread stays listed as an old one. */
export function settle(ctx: Ctx, agent: Agent): void {
  if (agent.kind !== 'bot') return
  const main = mainThread(ctx, agent)
  if (agent.currentSessionId !== main.id) ctx.agents.switchTo(agent.id, main.id)
}

/** The Bot is new or its status changed: it has a row for its chat, and clients get the list (it also carries working/idle). */
export function onAgent(ctx: Ctx, agent: Agent): void {
  if (agent.kind !== 'bot') return
  ensure(ctx, agent)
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
  const reply = b.kind === 'assistant_text' && !b.streaming && !b.held
  if ((!owner && !reply) || !plain(e.sessionId)) return
  const agent = ctx.agents.get(e.agentId)
  if (!agent || agent.kind !== 'bot') return
  const t = store(ctx).get(e.sessionId)
  if (!t) return
  const next: Thread = { ...t, lastActivityAt: Math.max(t.lastActivityAt, e.createdAt) }
  if (b.kind === 'user_message' || b.kind === 'assistant_text') { const x = excerpt(b.text); if (x) next.lastMessage = x }
  store(ctx).put(next)
  push(ctx, e.agentId)
}

/** Set a thread's tags (the thread menu). */
export function setTags(ctx: Ctx, agentId: string, sid: string, input: unknown): ThreadInfo {
  const a = ctx.agents.get(agentId)
  if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  const t = store(ctx).get(sid)
  if (!t || t.agentId !== agentId) throw new HttpError(404, 'No such thread')
  const tags = normalizeTags(input)
  const { tags: _old, ...rest } = t
  store(ctx).put(tags.length ? { ...rest, tags } : rest)
  push(ctx, agentId)
  return view(ctx, a).find((x) => x.id === sid) ?? { id: sid, agentId, title: t.title, createdAt: t.createdAt, lastActivityAt: t.lastActivityAt, approval: false, lastMessage: t.lastMessage ?? '', state: 'idle', tags }
}

const bot = (ctx: Ctx, id: string): Agent => {
  const a = ctx.agents.get(id)
  if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  return a
}

/**
 * Start fresh: a thin divider in the Main chat, and from there the Bot's model context excludes everything above it (memory and the system prompt still apply).
 * The chat's outside-content latch clears with it, and only because nothing from before the divider can reach the model afterwards:
 * the message history is cut (Messages.cut), the context tree's summaries for the chat are dropped (their ranges pointed into the old history),
 * and the plan checkpoint is cleared. A run in progress, or a waiting approval, refuses it (409): either would carry old content past the cut.
 */
export function startFresh(ctx: Ctx, agentId: string): Entry {
  const agent = bot(ctx, agentId)
  const sid = agent.currentSessionId
  const why = ctx.loop.cutBlocker(agent.id)
  if (why) throw new HttpError(409, why)
  ctx.msgs.cut(sid)
  // Sessions derived from this chat (an invited Bot's `<sid>:<guest>`) hold copies of the old history too.
  const kids = `${sid.replace(/[\\%_]/g, '\\$&')}:%`
  ctx.db.prepare("DELETE FROM messages WHERE session_id LIKE ? ESCAPE '\\'").run(kids)
  for (const p of ctx.plugins.list()) { try { p.onChatCut?.(ctx, agent.id, sid) } catch (e) { log.error('plugin', `[plugin ${p.id}] onChatCut failed: ${errMsg(e)}`) } } // their per-chat state that pointed into the cut history
  ctx.db.prepare("DELETE FROM settings WHERE key LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\'").run(`chattaint:${kids}`, `thread:${kids}`)
  kvSet(ctx.db, `notices:${agent.id}`, '[]') // pending "owner accepted..." notes written before the divider
  clearCheckpoint(ctx.db, agent.id)
  clearLedger(ctx.db, agent.id)
  ctx.loop.forgetChat(agent.id, sid)
  ctx.agents.resetModes(agent.id)
  const e = ctx.tx.add(agent.id, sid, { kind: 'notice', fresh: true, text: `New topic · ${agent.name} starts with a clean slate. Earlier messages are hidden; show them any time` })
  push(ctx, agent.id)
  return e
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
      s.put({ id: sid, agentId: agent.id, title: titleFrom(f.body.text), createdAt: f.createdAt, lastActivityAt: last })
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
