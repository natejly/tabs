import { isNoReply, OUTCOME_NOISE, type CardModel, type Entry, type EntryBody } from '@tabs/protocol'
import { kvGet, kvSet, type DB } from './db.js'
import type { Hub } from './events.js'
import type { Msg } from './claude.js'
import { errMsg, uid } from './util.js'
import { log } from './log.js'

const row = (r: unknown): Entry => JSON.parse((r as { data: string }).data) as Entry

/** The entries after the latest Start fresh divider (all of them when there is none). For any page of a chat that feeds a model. */
export function afterFresh(entries: Entry[]): Entry[] {
  const at = entries.map((e) => e.body.kind === 'notice' && e.body.fresh === true).lastIndexOf(true)
  return at < 0 ? entries : entries.slice(at + 1)
}

/** kv key of the updatedSeq high-water mark, and how far ahead it is reserved (one kv write per RESERVE bumps). */
const UPD_KEY = 'updatedSeqMark', UPD_RESERVE = 1000

/**
 * The only output channel. `seq` is per-agent monotonic and fixed at creation;
 * every add/update stamps a fresh global `updatedSeq` so SSE replay can resume.
 */
export class Transcript {
  private upd: number
  constructor(private db: DB, private hub: Hub) {
    // Never lower than a value clients may already hold: the high-water mark outlives deleted Bots (whose rows held the top values) and is reserved ahead, so a restart skips at most RESERVE.
    this.upd = Math.max((db.prepare('SELECT MAX(updated_seq) AS m FROM entries').get() as { m: number | null }).m ?? 0, Number(kvGet(db, UPD_KEY)) || 0)
    this.reserved = this.upd
  }
  private reserved: number
  private next(): number {
    if (++this.upd > this.reserved) { this.reserved = this.upd + UPD_RESERVE; kvSet(this.db, UPD_KEY, String(this.reserved)) }
    return this.upd
  }

  /** Set by createCtx: the owning plugin's CardSpec for a widget. Kept out of core's knowledge of any plugin. */
  cardOf?: (pluginId: string, type: string, data: unknown, state: string) => CardModel | undefined

  /** Widget bodies carry a server-built `card` that follows data/state; a throwing spec just leaves it off. */
  private withCard(body: EntryBody): EntryBody {
    if (body.kind !== 'widget') return body
    const { card: _old, ...rest } = body
    let card: CardModel | undefined
    try { card = this.cardOf?.(body.pluginId, body.type, body.data, body.state) } catch (e) { log.error('plugin', `[plugin ${body.pluginId}] card ${body.type} failed: ${errMsg(e)}`) }
    return card ? { ...rest, card } : rest
  }

  add(agentId: string, sessionId: string, body: EntryBody, authorAgentId?: string, entryId = uid()): Entry {
    body = this.withCard(body)
    const seq = (this.db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM entries WHERE agent_id=?').get(agentId) as { n: number }).n
    const entry: Entry = { seq, updatedSeq: this.next(), entryId, agentId, sessionId, body, createdAt: Date.now() }
    if (authorAgentId) entry.authorAgentId = authorAgentId
    this.db
      .prepare('INSERT INTO entries(entry_id,agent_id,session_id,seq,updated_seq,kind,data) VALUES(?,?,?,?,?,?,?)')
      .run(entryId, agentId, sessionId, seq, entry.updatedSeq, body.kind, JSON.stringify(entry))
    this.hub.publish('entry', entry)
    return entry
  }

  /** The newest seq in this Bot's transcript (0 when empty). */
  lastSeq(agentId: string): number { return (this.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM entries WHERE agent_id=?').get(agentId) as { n: number }).n }

  /** Merge `patch` into the entry body and bump updatedSeq. */
  update(entryId: string, patch: Partial<EntryBody>): Entry | undefined {
    const old = this.get(entryId)
    if (!old) return undefined
    const entry: Entry = { ...old, updatedSeq: this.next(), body: this.withCard({ ...old.body, ...patch } as EntryBody) }
    this.db.prepare('UPDATE entries SET updated_seq=?, data=? WHERE entry_id=?').run(entry.updatedSeq, JSON.stringify(entry), entryId)
    this.hub.publish('entry', entry)
    return entry
  }

  /** Boot: a crash mid-reply leaves streaming entries open forever; close them (partial text stays) so clients and search see them. */
  closeStreaming(): number {
    const rows = this.db.prepare("SELECT entry_id FROM entries WHERE kind IN ('assistant_text','thinking') AND json_extract(data,'$.body.streaming')=1").all() as { entry_id: string }[]
    for (const r of rows) this.update(r.entry_id, { streaming: false })
    return rows.length
  }

  get(entryId: string): Entry | undefined {
    const r = this.db.prepare('SELECT data FROM entries WHERE entry_id=?').get(entryId)
    return r ? row(r) : undefined
  }

  /** Owner messages still marked waiting (`queued` behind a turn, `steering` into one): boot and run-end reconcile find the ones no queue holds. With `agentId`, one Bot's only (index scan). */
  waitingMessages(agentId?: string): Entry[] {
    const waiting = "kind='user_message' AND (json_extract(data,'$.body.queued')=1 OR json_extract(data,'$.body.steering')=1)"
    return (agentId ? this.db.prepare(`SELECT data FROM entries WHERE agent_id=? AND ${waiting}`).all(agentId) : this.db.prepare(`SELECT data FROM entries WHERE ${waiting}`).all()).map(row)
  }

  /** Every entry of `kind` whose body.status is one of `statuses`, any age (boot reconcile; no paging window). */
  byStatus(kind: string, statuses: string[]): Entry[] {
    return this.db.prepare(`SELECT data FROM entries WHERE kind=? AND json_extract(data,'$.body.status') IN (${statuses.map(() => '?').join(',')})`).all(kind, ...statuses).map(row)
  }

  /** Widget entries of one plugin still waiting on the owner (boot reconcile). */
  activeWidgets(pluginId: string, agentId?: string, sessionId?: string): Entry[] {
    // Scoped to an agent/session it uses the agent_id index; page() caps at 500, which would miss old cards in a long session.
    return this.db.prepare(`SELECT data FROM entries WHERE kind='widget' AND json_extract(data,'$.body.state')='active' AND json_extract(data,'$.body.pluginId')=?${agentId ? ' AND agent_id=?' : ''}${sessionId ? ' AND session_id=?' : ''}`).all(pluginId, ...(agentId ? [agentId] : []), ...(sessionId ? [sessionId] : [])).map(row)
  }

  /** Newest `limit` entries with seq < before (optionally of one session), returned oldest first. */
  page(agentId: string, before?: number, limit = 100, sessionId?: string): Entry[] {
    const rows = this.db
      .prepare(`SELECT data FROM entries WHERE agent_id=? AND seq<?${sessionId ? ' AND session_id=?' : ''} ORDER BY seq DESC LIMIT ?`)
      .all(agentId, before ?? Number.MAX_SAFE_INTEGER, ...(sessionId ? [sessionId] : []), Math.min(Math.max(limit, 1), 500))
    return rows.map(row).reverse()
  }

  /** Find in thread: ids and seqs of the owner and Bot messages and plan steps of one session whose text contains `q` (case-insensitive), oldest first. ponytail: LIKE scan of the session, capped at 500 hits. */
  find(agentId: string, sessionId: string, q: string): { entryId: string; seq: number }[] {
    const needle = q.toLowerCase()
    if (!needle.trim()) return []
    const out: { entryId: string; seq: number }[] = []
    for (const r of this.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind IN ('user_message','assistant_text','plan') ORDER BY seq").all(agentId, sessionId)) {
      const e = row(r)
      const text = e.body.kind === 'user_message' || e.body.kind === 'assistant_text' ? e.body.text : e.body.kind === 'plan' ? e.body.todos.map((t) => t.content).join('\n') : ''
      if (text.toLowerCase().includes(needle)) out.push({ entryId: e.entryId, seq: e.seq })
      if (out.length >= 500) break
    }
    return out
  }

  /** Entries touched after `since`, oldest update first. Without agentId only the newest 200. ponytail: per-agent replay capped at 1000. `truncated`: older matches were dropped, so the caller must tell the client to refetch. */
  replay(since: number, agentId?: string): { entries: Entry[]; truncated: boolean } {
    const cap = agentId ? 1000 : 200
    const rows = agentId
      ? this.db.prepare('SELECT data FROM entries WHERE agent_id=? AND updated_seq>? ORDER BY updated_seq DESC LIMIT ?').all(agentId, since, cap + 1)
      : this.db.prepare('SELECT data FROM entries WHERE updated_seq>? ORDER BY updated_seq DESC LIMIT ?').all(since, cap + 1)
    const truncated = rows.length > cap
    return { entries: rows.slice(0, cap).map(row).reverse(), truncated }
  }

  since(since: number, agentId?: string): Entry[] { return this.replay(since, agentId).entries }

  /** Entries of an agent after a seq, oldest first (thread context). */
  after(agentId: string, seq: number): Entry[] {
    return this.db.prepare('SELECT data FROM entries WHERE agent_id=? AND seq>? ORDER BY seq').all(agentId, seq).map(row)
  }

  count(agentId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM entries WHERE agent_id=?').get(agentId) as { n: number }).n
  }

  lastUserText(agentId: string): string {
    const r = this.db.prepare("SELECT data FROM entries WHERE agent_id=? AND kind='user_message' ORDER BY seq DESC LIMIT 1").get(agentId)
    const b = r ? row(r).body : undefined
    return b?.kind === 'user_message' ? b.text : ''
  }

  /** The owner's newest own message in one chat: not a Bot's, and not text written for them (`scripted`). */
  lastOwner(agentId: string, sessionId: string): Entry | undefined {
    const r = this.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind='user_message' AND json_extract(data,'$.body.initiator')='user' AND json_extract(data,'$.body.from') IS NULL AND json_extract(data,'$.body.scripted') IS NOT 1 ORDER BY seq DESC LIMIT 1").get(agentId, sessionId)
    return r ? row(r) : undefined
  }

  /** Newest owner/assistant text per agent (raw, capped): the expanded sidebar's preview line. Held and still-empty entries are skipped. */
  lastTexts(): Record<string, string> {
    const w = "kind IN ('user_message','assistant_text') AND json_extract(data,'$.body.text')<>'' AND COALESCE(json_extract(data,'$.body.held'),0)=0 AND json_extract(data,'$.body.text') NOT LIKE '%NO!_REPLY%' ESCAPE '!'"
    // Per Bot, newest first through the (agent_id, seq) index and stop at the first hit: no table-wide JSON scan on every client reconnect.
    const one = this.db.prepare(`SELECT substr(json_extract(data,'$.body.text'),1,400) AS t FROM entries WHERE agent_id=? AND ${w} ORDER BY seq DESC LIMIT 1`)
    const out: Record<string, string> = {}
    for (const id of this.agentIds()) { const r = one.get(id) as { t: string } | undefined; if (r) out[id] = r.t }
    return out
  }

  private agentIds(): string[] { return (this.db.prepare('SELECT DISTINCT agent_id AS id FROM entries').all() as { id: string }[]).map((r) => r.id) }

  /** Bots whose chat ends on an error: agent id -> session id and seq of the newest outcome entry (noise kinds skipped), listed only when that entry is an `error`. */
  lastFailed(): Record<string, { sessionId: string; seq: number }> {
    const noise = [...OUTCOME_NOISE].map((k) => `'${k}'`).join(',')
    const one = this.db.prepare(`SELECT session_id AS s, kind, seq FROM entries WHERE agent_id=? AND kind NOT IN (${noise}) ORDER BY seq DESC LIMIT 1`)
    const out: Record<string, { sessionId: string; seq: number }> = {}
    for (const id of this.agentIds()) { const r = one.get(id) as { s: string; kind: string; seq: number } | undefined; if (r?.kind === 'error') out[id] = { sessionId: r.s, seq: r.seq } }
    return out
  }

  /** The tool_call entry for a Claude tool_use id (restart recovery). */
  toolCall(toolUseId: string): Entry | undefined {
    const r = this.db.prepare("SELECT data FROM entries WHERE kind='tool_call' AND json_extract(data,'$.body.toolUseId')=? LIMIT 1").get(toolUseId)
    return r ? row(r) : undefined
  }

  /** Seq of the latest Start fresh divider in a chat; 0 when it has none. */
  freshSeq(agentId: string, sessionId: string): number {
    return (this.db.prepare("SELECT MAX(seq) AS q FROM entries WHERE agent_id=? AND session_id=? AND kind='notice' AND json_extract(data,'$.body.fresh')=1").get(agentId, sessionId) as { q: number | null }).q ?? 0
  }

  /** P7: past user/assistant text containing any query word, best match then newest first. ponytail: LIKE scan of the newest 3000 rows, FTS5 if this gets slow. */
  search(agentId: string, query: string, sinceMs: number, limit = 20, modelFacing = false): Entry[] {
    // modelFacing: text above a chat's latest Start fresh divider must not reach a model through search
    const cut = new Map(modelFacing ? (this.db.prepare("SELECT session_id AS s, MAX(seq) AS q FROM entries WHERE agent_id=? AND kind='notice' AND json_extract(data,'$.body.fresh')=1 GROUP BY session_id").all(agentId) as { s: string; q: number }[]).map((r) => [r.s, r.q] as const) : [])
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const rows = this.db
      .prepare("SELECT data FROM entries WHERE agent_id=? AND kind IN ('user_message','assistant_text','plan') ORDER BY seq DESC LIMIT 3000")
      .all(agentId)
      .map(row)
    const textOf = (e: Entry) => (e.body.kind === 'user_message' || e.body.kind === 'assistant_text' ? e.body.text.toLowerCase() : '')
    return rows
      .filter((e) => e.seq > (cut.get(e.sessionId) ?? 0) && e.createdAt >= sinceMs && !(e.body.kind === 'assistant_text' && (e.body.streaming || isNoReply(e.body.text))))
      .map((e) => ({ e, n: words.filter((w) => textOf(e).includes(w)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n) // stable: newest first within equal scores
      .slice(0, limit)
      .map((x) => x.e)
  }

  /** entries_fts hits, those with every word first, then any word. Throws when the query has no words FTS can use. */
  private ranked(query: string, limit: number, agentId?: string, sinceMs = 0): Entry[] {
    const toks = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])].slice(0, 8)
    if (!toks.length) throw new Error('no tokens')
    const q = (sep: string) => toks.map((t, i) => `"${t}"${i === toks.length - 1 ? '*' : ''}`).join(sep)
    const run = (match: string): Entry[] => this.db
      .prepare(`SELECT e.data FROM entries_fts f JOIN entries e ON e.rowid = f.rowid WHERE entries_fts MATCH ?${agentId ? " AND e.agent_id=? AND json_extract(e.data,'$.createdAt')>=?" : ''} ORDER BY bm25(entries_fts) LIMIT ?`)
      .all(match, ...(agentId ? [agentId, sinceMs] : []), limit).map(row)
    const seen = new Set<string>()
    return [...run(q(' AND ')), ...(toks.length > 1 ? run(q(' OR ')) : [])].filter((e) => !seen.has(e.entryId) && seen.add(e.entryId))
  }

  /** What a model may be shown of a chat: nothing above its latest Start fresh divider, no unfinished or silent reply. */
  private readable(agentId: string): (e: Entry) => boolean {
    const cut = new Map((this.db.prepare("SELECT session_id AS s, MAX(seq) AS q FROM entries WHERE agent_id=? AND kind='notice' AND json_extract(data,'$.body.fresh')=1 GROUP BY session_id").all(agentId) as { s: string; q: number }[]).map((r) => [r.s, r.q] as const))
    return (e) => e.seq > (cut.get(e.sessionId) ?? 0) && (e.body.kind === 'user_message' || (e.body.kind === 'assistant_text' && !e.body.streaming && !isNoReply(e.body.text)))
  }

  /** The model's history search: the full-text index over every chat of this Bot, with a substring scan for what the index cannot split into words. */
  searchChats(agentId: string, query: string, sinceMs = 0, limit = 20): Entry[] {
    const ok = this.readable(agentId)
    let hits: Entry[] = []
    try { hits = this.ranked(query, 500, agentId, sinceMs).filter(ok).slice(0, limit) } catch { /* no words */ }
    return hits.length ? hits : this.search(agentId, query, sinceMs, limit, true)
  }

  /** The messages either side of one (by its `seq`), in its own chat. */
  around(agentId: string, seq: number, side = 4): Entry[] {
    const at = this.db.prepare('SELECT session_id AS s FROM entries WHERE agent_id=? AND seq=?').get(agentId, seq) as { s: string } | undefined
    if (!at) return []
    const ok = this.readable(agentId)
    const take = (op: string, dir: string, n: number): Entry[] => this.db
      .prepare(`SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind IN ('user_message','assistant_text') AND seq${op}? ORDER BY seq ${dir} LIMIT ?`)
      .all(agentId, at.s, seq, n).map(row).filter(ok)
    return [...take('<', 'DESC', side).reverse(), ...take('>=', 'ASC', side + 1)]
  }

  /** Palette search: BM25 over entries_fts (porter stems, last word a prefix), entries with every word first, then any word. Falls back to a substring scan if FTS errors. */
  searchText(query: string, limit = 8): Entry[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const ok = (e: Entry) => !(e.body.kind === 'assistant_text' && (e.body.streaming || isNoReply(e.body.text)))
    try {
      return this.ranked(query, limit * 4).filter(ok).slice(0, limit)
    } catch {
      const textOf = (e: Entry) => (e.body.kind === 'user_message' || e.body.kind === 'assistant_text' ? e.body.text.toLowerCase() : '')
      return this.db
        .prepare("SELECT data FROM entries WHERE kind IN ('user_message','assistant_text') ORDER BY updated_seq DESC LIMIT 4000")
        .all()
        .map(row)
        .filter((e) => ok(e) && words.every((w) => textOf(e).includes(w)))
        .slice(0, limit)
    }
  }

  /**
   * Past conversations of an agent (every session but `except`): id, when it last moved, and its owner/assistant text in order. Newest `limit` sessions.
   * `tainted`: untrusted content was read in it, or something other than the owner started a turn (assistant text may quote that content).
   */
  sessions(agentId: string, except: string, limit = 30): { id: string; updatedAt: number; tainted: boolean; messages: { role: 'owner' | 'you'; at: number; text: string }[] }[] {
    const ids = this.db
      .prepare("SELECT session_id AS s FROM entries WHERE agent_id=? AND session_id<>? AND kind IN ('user_message','assistant_text') GROUP BY session_id ORDER BY MAX(seq) DESC LIMIT ?")
      .all(agentId, except, limit) as { s: string }[]
    return ids.map(({ s }) => {
      const messages: { role: 'owner' | 'you'; at: number; text: string }[] = []
      let tainted = false
      for (const e of this.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind IN ('user_message','assistant_text','tool_call') ORDER BY seq").all(agentId, s).map(row)) {
        const b = e.body
        if (b.kind === 'tool_call') tainted ||= !!b.tainted
        else if (b.kind === 'user_message') (messages.push({ role: 'owner', at: e.createdAt, text: b.text }), (tainted ||= b.initiator !== 'user'))
        else if (b.kind === 'assistant_text' && !b.streaming) messages.push({ role: 'you', at: e.createdAt, text: b.text })
      }
      return { id: s, updatedAt: messages.at(-1)?.at ?? 0, tainted, messages }
    })
  }

  removeAgent(agentId: string): void {
    this.db.prepare('DELETE FROM entries WHERE agent_id=?').run(agentId)
  }
}

export const IMAGE_STUB = '[image removed: it was too large or unreadable for the model]'
/** Replace every image block (incl. inside tool results) with a text stub. */
export const stubImages = (c: unknown): unknown =>
  Array.isArray(c) ? c.map((b) => (b?.type === 'image' ? { type: 'text', text: IMAGE_STUB } : b?.type === 'tool_result' ? { ...b, content: stubImages(b.content) } : b)) : c

/** Append-only Claude MessageParams per session. Earlier turns are never rewritten. */
export const SCREENSHOT_STUB = '[screenshot omitted]'
export const PAGE_STUB = '[page image omitted: read it again if you still need it]'
export const PAGE_KEEP = 12
/**
 * Images a tool handed the model (`ToolCtx.attach`) are big and go stale at once: keep only the latest `keep`, turn the older
 * ones into a short text. Images of a document tool (`isDocTool`, `ToolDef.keepImages`) are read across rounds: those from the
 * current turn keep the latest `PAGE_KEEP` instead, and earlier turns fall back to `keep`. Pure; messages with nothing to change
 * are returned as they are. User-attached images are never touched.
 */
export function pruneImages(msgs: Msg[], keep = 2, isDocTool?: (toolName: string) => boolean): Msg[] {
  const isImg = (b: unknown) => (b as { type?: string })?.type === 'image'
  const names = new Map<string, string>()
  for (const m of msgs) if (m.role === 'assistant' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_use') names.set(b.id, b.name)
  let turn = 0 // the newest user message with anything but tool results starts the current turn
  msgs.forEach((m, i) => { if (m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type !== 'tool_result'))) turn = i })
  const slots: { m: number; b: number; x: number; doc: boolean; cur: boolean }[] = []
  msgs.forEach((m, mi) => {
    if (m.role !== 'user' || !Array.isArray(m.content)) return
    m.content.forEach((b, bi) => {
      if (b.type !== 'tool_result' || !Array.isArray(b.content)) return
      const doc = !!isDocTool?.(names.get(b.tool_use_id) ?? '')
      b.content.forEach((x, xi) => { if (isImg(x)) slots.push({ m: mi, b: bi, x: xi, doc, cur: doc && mi >= turn }) })
    })
  })
  const drop = new Set<string>()
  const mark = (list: typeof slots, n: number) => list.slice(0, Math.max(0, list.length - n)).forEach((s) => drop.add(`${s.m}.${s.b}.${s.x}`))
  mark(slots.filter((s) => s.cur), PAGE_KEEP)
  mark(slots.filter((s) => !s.cur), keep)
  if (!drop.size) return msgs
  const doc = new Map(slots.map((s) => [`${s.m}.${s.b}.${s.x}`, s.doc]))
  return msgs.map((m, mi) => {
    if (!slots.some((s) => s.m === mi && drop.has(`${mi}.${s.b}.${s.x}`))) return m
    const content = (m.content as Exclude<Msg['content'], string>).map((b, bi) =>
      b.type === 'tool_result' && Array.isArray(b.content)
        ? { ...b, content: b.content.map((x, xi) => { const k = `${mi}.${bi}.${xi}`; return drop.has(k) ? { type: 'text' as const, text: doc.get(k) ? PAGE_STUB : SCREENSHOT_STUB } : x }) }
        : b,
    )
    return { ...m, content } as Msg
  })
}

/** What the history holds for a turn that ended without words: an empty assistant message is not valid there. */
export const EMPTY_REPLY = '(no reply)'
/** The same for one that ended without words on purpose (`ToolDef.quietAfter`): the word a model writes for that, which never shows. */
export const QUIET_REPLY = 'NO_REPLY'
/** Has this text something to read in it? NO_REPLY has not (nor as _NO_REPLY_), nor half of it from a step that was cut, nor an emoji alone. `open`: more may come, so "No" can still become it. */
export const legible = (text: string, open = false): boolean => {
  const w = text.replace(/[^\p{L}\p{N}_]/gu, '').toUpperCase()
  const c = w[0] === '_' ? w.replace(/^_+/, '').replace(/(?<!_)_+$/, '') : w // no backreference: a page of blank lines to write on would take seconds
  return !!c && !(QUIET_REPLY.startsWith(c) && (open || c.includes('_')))
}
/** Ends a reply that the owner's send-now cut, after the words they saw of it (there may be none). The turn goes on behind it. */
export const STEP_CUT = '[The owner sent a message and cut this reply here; they saw the text above.]'
/** The same when the connection to the model dropped: the turn asks it to go on, or ends there. */
export const PARTIAL_FAILED = '[This reply was cut off here by a model connection error; the owner saw the text above.]'

/**
 * A tool that reports the current state of something (`ToolDef.observation`: a page, a file) makes its older results stale once a
 * newer one for the same key exists. Replace the older ones with a short note; the newest per key stays whole. Pure and idempotent
 * (a stub is never re-stubbed), tool_use/tool_result pairing is untouched, errors are neither stubbed nor count as newer.
 */
export const SUPERSEDED_STUB = '[older result omitted: a newer one for the same target follows. Call the tool again if you need it.]'
export function stubSuperseded(msgs: Msg[], keyOf: (toolName: string, input: Record<string, unknown>) => string | undefined): Msg[] {
  const uses = new Map<string, string>() // tool_use id -> observation key
  const seen: { id: string; key: string }[] = []
  for (const m of msgs) {
    if (!Array.isArray(m.content)) continue
    for (const b of m.content) {
      if (b.type === 'tool_use') { const k = keyOf(b.name, (b.input ?? {}) as Record<string, unknown>); if (k !== undefined) uses.set(b.id, `${b.name}\0${k}`) }
      else if (b.type === 'tool_result' && !b.is_error && b.content !== SUPERSEDED_STUB && uses.has(b.tool_use_id)) seen.push({ id: b.tool_use_id, key: uses.get(b.tool_use_id)! })
    }
  }
  const newest = new Map(seen.map((x) => [x.key, x.id]))
  const stale = new Set(seen.filter((x) => newest.get(x.key) !== x.id).map((x) => x.id))
  if (!stale.size) return msgs
  return msgs.map((m) => {
    if (!Array.isArray(m.content) || !m.content.some((b) => b.type === 'tool_result' && stale.has(b.tool_use_id))) return m
    return { ...m, content: m.content.map((b) => (b.type === 'tool_result' && stale.has(b.tool_use_id) ? { ...b, content: SUPERSEDED_STUB } : b)) } as Msg
  })
}

export class Messages {
  constructor(private db: DB) {}
  append(sessionId: string, msg: Msg): void {
    this.db.prepare('INSERT INTO messages(session_id,data) VALUES(?,?)').run(sessionId, JSON.stringify(msg))
  }
  /** Rows at or below this id are before the session's latest Start fresh: the model never sees them. 0 = no cut. */
  private floor(sessionId: string): number {
    return Number(kvGet(this.db, `ctxfloor:${sessionId}`) ?? 0)
  }
  /** Start fresh: every later `load` begins after the messages stored now. The rows stay (the transcript is separate and untouched). */
  cut(sessionId: string): void {
    const top = (this.db.prepare('SELECT MAX(id) AS id FROM messages WHERE session_id=?').get(sessionId) as { id: number | null }).id ?? 0
    kvSet(this.db, `ctxfloor:${sessionId}`, String(top))
  }
  load(sessionId: string): Msg[] {
    return this.db
      .prepare('SELECT data FROM messages WHERE session_id=? AND id>? ORDER BY id')
      .all(sessionId, this.floor(sessionId))
      .map((r) => JSON.parse((r as { data: string }).data) as Msg)
  }
  clear(sessionId: string): void {
    this.db.prepare('DELETE FROM messages WHERE session_id=?').run(sessionId)
  }
  last(sessionId: string): Msg | undefined {
    const r = this.db.prepare('SELECT data FROM messages WHERE session_id=? AND id>? ORDER BY id DESC LIMIT 1').get(sessionId, this.floor(sessionId))
    return r ? (JSON.parse((r as { data: string }).data) as Msg) : undefined
  }
  /** Add a note to the last user message, or append one. A second `<resume>` note is ignored. */
  appendNote(sessionId: string, text: string): void {
    const row = this.db.prepare('SELECT id, data FROM messages WHERE session_id=? AND id>? ORDER BY id DESC LIMIT 1').get(sessionId, this.floor(sessionId)) as { id: number; data: string } | undefined
    if (row) {
      const m = JSON.parse(row.data) as Msg
      if (m.role === 'user') {
        const content = typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content
        if (content.some((b) => b.type === 'text' && b.text.includes('<resume>'))) return
        this.db.prepare('UPDATE messages SET data=? WHERE id=?').run(JSON.stringify({ ...m, content: [...content, { type: 'text', text }] }), row.id)
        return
      }
    }
    this.append(sessionId, { role: 'user', content: text })
  }
  /**
   * If the session ends with unanswered tool_use blocks (crash/restart), answer them so the next request is valid.
   * `known` may supply the real result of a tool that finished before the crash (P6: never re-run it).
   */
  repair(sessionId: string, known?: (toolUseId: string) => { content: string; isError: boolean } | undefined, why = 'Interrupted before the tool reported back. The call may have run partly or fully; check before repeating it.'): void {
    const last = this.last(sessionId)
    if (last?.role !== 'assistant' || !Array.isArray(last.content)) return
    const uses = last.content.filter((b) => b.type === 'tool_use')
    if (!uses.length) return
    this.append(sessionId, {
      role: 'user',
      content: uses.map((u) => {
        const id = (u as { id: string }).id
        const k = known?.(id)
        return { type: 'tool_result' as const, tool_use_id: id, content: k ? k.content || '(empty)' : why, ...(k && !k.isError ? {} : { is_error: true }) }
      }),
    })
  }
  /** Replace every image block in the session (incl. inside tool results) with a text stub. Returns whether any changed. */
  stripImages(sessionId: string): boolean {
    const walk = stubImages
    let changed = false
    const upd = this.db.prepare('UPDATE messages SET data=? WHERE id=?')
    for (const r of this.db.prepare('SELECT id, data FROM messages WHERE session_id=? ORDER BY id').all(sessionId) as { id: number; data: string }[]) {
      if (!r.data.includes('"image"')) continue
      const m = JSON.parse(r.data) as Msg
      const next = JSON.stringify({ ...m, content: walk(m.content) })
      if (next !== r.data) (upd.run(next, r.id), (changed = true))
    }
    return changed
  }
  /** `pruneImages` on the stored history, so at most `keep` tool images persist. */
  pruneToolImages(sessionId: string, keep = 2, isDocTool?: (toolName: string) => boolean): void {
    const rows = this.db.prepare('SELECT id, data FROM messages WHERE session_id=? ORDER BY id').all(sessionId) as { id: number; data: string }[]
    if (!rows.some((r) => r.data.includes('"image"'))) return
    const before = rows.map((r) => JSON.parse(r.data) as Msg)
    const after = pruneImages(before, keep, isDocTool)
    const upd = this.db.prepare('UPDATE messages SET data=? WHERE id=?')
    after.forEach((m, i) => { if (m !== before[i]) upd.run(JSON.stringify(m), rows[i].id) })
  }
  /** Keep only the last `turns` exchanges (a turn starts at a user message that is not a tool_result). Isolated sessions only (heartbeat). */
  trim(sessionId: string, turns: number): void {
    if (turns <= 0) return this.clear(sessionId) // no memory: starts[length - 0] is undefined
    const rows = this.db.prepare('SELECT id, data FROM messages WHERE session_id=? ORDER BY id').all(sessionId) as { id: number; data: string }[]
    const starts = rows.filter((r) => {
      const m = JSON.parse(r.data) as Msg
      return m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type !== 'tool_result'))
    })
    if (starts.length <= turns) return
    this.db.prepare('DELETE FROM messages WHERE session_id=? AND id<?').run(sessionId, starts[starts.length - turns].id)
  }
}
