import type { Entry, EntryBody } from '@grokbot/protocol'
import type { DB } from './db.js'
import type { Hub } from './events.js'
import type { Msg } from './claude.js'
import { uid } from './util.js'

const row = (r: unknown): Entry => JSON.parse((r as { data: string }).data) as Entry

/**
 * The only output channel. `seq` is per-agent monotonic and fixed at creation;
 * every add/update stamps a fresh global `updatedSeq` so SSE replay can resume.
 */
export class Transcript {
  private upd: number
  constructor(private db: DB, private hub: Hub) {
    this.upd = (db.prepare('SELECT MAX(updated_seq) AS m FROM entries').get() as { m: number | null }).m ?? 0
  }

  add(agentId: string, sessionId: string, body: EntryBody, authorAgentId?: string, entryId = uid()): Entry {
    const seq = (this.db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM entries WHERE agent_id=?').get(agentId) as { n: number }).n
    const entry: Entry = { seq, updatedSeq: ++this.upd, entryId, agentId, sessionId, body, createdAt: Date.now() }
    if (authorAgentId) entry.authorAgentId = authorAgentId
    this.db
      .prepare('INSERT INTO entries(entry_id,agent_id,session_id,seq,updated_seq,kind,data) VALUES(?,?,?,?,?,?,?)')
      .run(entryId, agentId, sessionId, seq, entry.updatedSeq, body.kind, JSON.stringify(entry))
    this.hub.publish('entry', entry)
    return entry
  }

  /** Merge `patch` into the entry body and bump updatedSeq. */
  update(entryId: string, patch: Partial<EntryBody>): Entry | undefined {
    const old = this.get(entryId)
    if (!old) return undefined
    const entry: Entry = { ...old, updatedSeq: ++this.upd, body: { ...old.body, ...patch } as EntryBody }
    this.db.prepare('UPDATE entries SET updated_seq=?, data=? WHERE entry_id=?').run(entry.updatedSeq, JSON.stringify(entry), entryId)
    this.hub.publish('entry', entry)
    return entry
  }

  get(entryId: string): Entry | undefined {
    const r = this.db.prepare('SELECT data FROM entries WHERE entry_id=?').get(entryId)
    return r ? row(r) : undefined
  }

  /** Newest `limit` entries with seq < before, returned oldest first. */
  page(agentId: string, before?: number, limit = 100): Entry[] {
    const rows = this.db
      .prepare('SELECT data FROM entries WHERE agent_id=? AND seq<? ORDER BY seq DESC LIMIT ?')
      .all(agentId, before ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(limit, 1), 500))
    return rows.map(row).reverse()
  }

  /** Entries touched after `since`, oldest update first. Without agentId only the newest 200. ponytail: per-agent replay capped at 1000. */
  since(since: number, agentId?: string): Entry[] {
    const rows = agentId
      ? this.db.prepare('SELECT data FROM entries WHERE agent_id=? AND updated_seq>? ORDER BY updated_seq DESC LIMIT 1000').all(agentId, since)
      : this.db.prepare('SELECT data FROM entries WHERE updated_seq>? ORDER BY updated_seq DESC LIMIT 200').all(since)
    return rows.map(row).reverse()
  }

  /** Entries of an agent after a seq, oldest first (room context). */
  after(agentId: string, seq: number): Entry[] {
    return this.db.prepare('SELECT data FROM entries WHERE agent_id=? AND seq>? ORDER BY seq').all(agentId, seq).map(row)
  }

  lastUserText(agentId: string): string {
    const r = this.db.prepare("SELECT data FROM entries WHERE agent_id=? AND kind='user_message' ORDER BY seq DESC LIMIT 1").get(agentId)
    const b = r ? row(r).body : undefined
    return b?.kind === 'user_message' ? b.text : ''
  }

  removeAgent(agentId: string): void {
    this.db.prepare('DELETE FROM entries WHERE agent_id=?').run(agentId)
  }
}

/** Append-only Claude MessageParams per session. Earlier turns are never rewritten. */
export class Messages {
  constructor(private db: DB) {}
  append(sessionId: string, msg: Msg): void {
    this.db.prepare('INSERT INTO messages(session_id,data) VALUES(?,?)').run(sessionId, JSON.stringify(msg))
  }
  load(sessionId: string): Msg[] {
    return this.db
      .prepare('SELECT data FROM messages WHERE session_id=? ORDER BY id')
      .all(sessionId)
      .map((r) => JSON.parse((r as { data: string }).data) as Msg)
  }
  /** If the session ends with unanswered tool_use blocks (crash/restart), answer them so the next request is valid. */
  repair(sessionId: string): void {
    const last = this.load(sessionId).at(-1)
    if (last?.role !== 'assistant' || !Array.isArray(last.content)) return
    const uses = last.content.filter((b) => b.type === 'tool_use')
    if (!uses.length) return
    this.append(sessionId, {
      role: 'user',
      content: uses.map((u) => ({
        type: 'tool_result' as const,
        tool_use_id: (u as { id: string }).id,
        is_error: true,
        content: 'Interrupted before the tool finished.',
      })),
    })
  }
}
