import type { CodeSearchHit, CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { redactSecrets } from '../../redact.js'
import { clean } from './nativesessions.js'
import { sessions, type Rec } from './store.js'
import { hiddenSessionIds } from './tagfilter.js'

/**
 * Full-text search over the owner's Boathouse coding sessions: title, prompt, edited file names and what was said (assistant text and the owner's messages). One FTS5 row per
 * session in a table this plugin owns (never db.ts). The index is rebuilt lazily: a search first re-reads only the sessions whose signature (title, files, turns, last event) changed.
 */
const TABLE = 'claude_code_fts', META = 'claude_code_fts_meta'
const BODY_CAP = 200_000
const MARK_A = '\u0001', MARK_B = '\u0002'

/** Plugin `migrate`: creates the tables. Search is optional, so a SQLite without FTS5 only turns it off. */
export function ensureSearch(ctx: Ctx): boolean {
  try {
    ctx.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ${TABLE} USING fts5(sid UNINDEXED, title, prompt, files, body, tokenize='unicode61 remove_diacritics 2')`)
    ctx.db.exec(`CREATE TABLE IF NOT EXISTS ${META}(sid TEXT PRIMARY KEY, sig TEXT NOT NULL)`)
    return true
  } catch (e) { log.error('claude-code', '[claude-code] search index unavailable:', { extra: e instanceof Error ? e.message : e }); return false }
}

const plain = (s: string): string => clean(redactSecrets(s), BODY_CAP)

function bodyOf(ctx: Ctx, id: string): string {
  const out: string[] = []
  let n = 0
  for (const r of ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? ORDER BY seq').iterate(id) as Iterable<{ data: string }>) {
    let e: CodeEvent
    try { e = JSON.parse(r.data) as CodeEvent } catch { continue }
    const t = e.kind === 'text' ? e.text : e.kind === 'note' && e.from === 'owner' ? e.text.replace(/^Owner(?: \(queued\))?: /, '') : e.kind === 'note' && e.from === 'imported' ? e.text : ''
    if (!t) continue
    out.push(t); n += t.length
    if (n > BODY_CAP) break
  }
  return out.join('\n')
}

const sigOf = (s: Rec, seq: number): string => `${s.title}|${s.files.length}|${s.turns}|${s.state}|${seq}`

export function syncIndex(ctx: Ctx): void {
  const have = new Map((ctx.db.prepare(`SELECT sid, sig FROM ${META}`).all() as { sid: string; sig: string }[]).map((r) => [r.sid, r.sig]))
  const seqs = new Map((ctx.db.prepare('SELECT session_id id, MAX(seq) m FROM claude_code_events GROUP BY session_id').all() as { id: string; m: number }[]).map((r) => [r.id, r.m]))
  const all = sessions(ctx).list()
  const live = new Set(all.map((s) => s.id))
  ctx.db.transaction(() => {
    for (const s of all) {
      const sig = sigOf(s, seqs.get(s.id) ?? 0)
      if (have.get(s.id) === sig) continue
      ctx.db.prepare(`DELETE FROM ${TABLE} WHERE sid=?`).run(s.id)
      ctx.db.prepare(`INSERT INTO ${TABLE}(sid,title,prompt,files,body) VALUES(?,?,?,?,?)`).run(s.id, plain(s.title), plain(s.prompt).slice(0, 4000), plain(s.files.join(' ')), plain(bodyOf(ctx, s.id)))
      ctx.db.prepare(`INSERT OR REPLACE INTO ${META}(sid,sig) VALUES(?,?)`).run(s.id, sig)
    }
    for (const sid of have.keys()) if (!live.has(sid)) { ctx.db.prepare(`DELETE FROM ${TABLE} WHERE sid=?`).run(sid); ctx.db.prepare(`DELETE FROM ${META} WHERE sid=?`).run(sid) }
  })()
}

/** The words of a query as an FTS5 expression: each a quoted prefix term, all required. Letters and digits only, so nothing the owner types is ever FTS syntax. */
/** Drop a session's rows (deleted session): its text must not outlive it. Never throws. */
export function dropFromIndex(ctx: Ctx, sid: string): void {
  try { ctx.db.prepare(`DELETE FROM ${TABLE} WHERE sid=?`).run(sid); ctx.db.prepare(`DELETE FROM ${META} WHERE sid=?`).run(sid) } catch { /* no index: nothing to drop */ }
}

export const matchOf = (q: string): string | undefined => {
  const words = q.normalize('NFKC').match(/[\p{L}\p{N}_]+/gu)?.slice(0, 8)
  return words?.length ? words.map((w) => `"${w}"*`).join(' ') : undefined
}

/** Best first: a title hit outweighs a file name, a file name outweighs the prompt, the prompt outweighs the transcript. */
export function searchSessions(ctx: Ctx, q: string, limit = 30): CodeSearchHit[] {
  const m = matchOf(q)
  if (!m) return []
  try { syncIndex(ctx) } catch { return [] } // no FTS5 in this SQLite (or the tables are gone): search is off, not an error
  let rows: { sid: string; snip: string }[]
  try { rows = ctx.db.prepare(`SELECT sid, snippet(${TABLE}, -1, ?, ?, '…', 14) snip FROM ${TABLE} WHERE ${TABLE} MATCH ? ORDER BY bm25(${TABLE}, 0, 12, 3, 6, 1) LIMIT ?`).all(MARK_A, MARK_B, m, Math.min(Math.max(limit, 1), 100)) as { sid: string; snip: string }[] } catch { return [] }
  const out: CodeSearchHit[] = []
  const hidden = hiddenSessionIds(ctx)
  for (const r of rows) {
    const s = sessions(ctx).get(r.sid)
    if (!s || s.archivedAt || hidden.has(s.id)) continue // archived sessions are out of search
    out.push({ sessionId: s.id, title: s.title, repoId: s.repoId, ...(s.branch ? { branch: s.branch } : {}), ...(s.engine ? { engine: s.engine } : {}), ...(s.phase ? { phase: s.phase } : {}), at: s.endedAt ?? s.startedAt ?? s.createdAt, snippet: r.snip.replace(/\s+/g, ' ').slice(0, 300), ...(s.pinnedAt ? { pinned: true as const } : {}), ...(s.settledAt ? { settled: true as const } : {}) })
  }
  return out
}
