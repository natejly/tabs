import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { RagDoc, RagHit } from '../../slots.js'
import { chunk, chunkKindOf } from './chunk.js'
import type { Embedder } from './embedder.js'

export const RAG_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS rag_docs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL, hash TEXT NOT NULL, embedder TEXT, source TEXT, updated_at INTEGER NOT NULL, state TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, next_at INTEGER, importance REAL NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS rag_docs_owner ON rag_docs(owner, kind)`,
  `CREATE TABLE IF NOT EXISTS rag_chunks(id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, n INTEGER NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL, hash TEXT NOT NULL, vec BLOB)`,
  `CREATE INDEX IF NOT EXISTS rag_chunks_doc ON rag_chunks(doc_id, n)`,
  // Vectors live apart from chunks, keyed by embedder: one index per provider, only the active one is read or written (rag_chunks.vec is a legacy column, ignored).
  `CREATE TABLE IF NOT EXISTS rag_vecs(chunk_id TEXT NOT NULL, embedder TEXT NOT NULL, vec BLOB NOT NULL, PRIMARY KEY(chunk_id, embedder))`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS rag_fts USING fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text, tokenize='porter unicode61')`,
]

export type { Embedder }
/** The embedder applies its own task prompts (EmbeddingGemma: `task: search result | query: ...`); the store passes `docText` / `queryText`. */
export const docText = (title: string, chunkText: string) => `title: ${title || 'none'} | text: ${chunkText}`
export const queryText = (q: string) => q

export interface SearchOpts { owners: string[]; kinds?: RagDoc['kind'][]; ref?: string; folder?: string; k?: number; signal?: AbortSignal; /** Run a single ranked list instead of the fusion (eval). */ only?: 'keyword' | 'semantic' }

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const TOP = 50, PER_DOC = 3, BATCH = 16, RERANK_TOP = 20
const DAY_MS = 86_400_000
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const clampUses = (n: number) => Math.max(0, Math.floor(n))

/** Older databases predate these columns. CREATE IF NOT EXISTS does not add them. */
export function ensureRankColumns(db: Database.Database): void {
  const names = new Set((db.prepare('PRAGMA table_info(rag_docs)').all() as { name: string }[]).map((c) => c.name))
  if (!names.has('importance')) db.exec('ALTER TABLE rag_docs ADD COLUMN importance REAL NOT NULL DEFAULT 0')
  if (!names.has('uses')) db.exec('ALTER TABLE rag_docs ADD COLUMN uses INTEGER NOT NULL DEFAULT 0')
}

/**
 * Added after fusion. Weights sum to 0.09, under the 0.1 gap between a phrase hit (+1.2) and the best non-phrase (1.1),
 * so an exact phrase still leads. Recency halves every 30 days; use-count saturates at 20.
 * ponytail: fixed weights, retune when a ranked eval says a signal is too weak or too strong.
 */
export function rankBoost(s: { updatedAt: number; importance?: number; uses?: number }, now = Date.now()): number {
  const recency = 0.5 ** (Math.max(0, now - s.updatedAt) / DAY_MS / 30)
  const use = Math.min(1, Math.log1p(clampUses(s.uses ?? 0)) / Math.log1p(20))
  return 0.03 * recency + 0.05 * clamp01(s.importance ?? 0) + 0.01 * use
}

/** null = off, no model, or the reranker failed. The caller keeps fusion order. */
export type Reranker = (q: string, documents: string[], signal?: AbortSignal) => Promise<number[] | null>

/** A keyword hit: positive bm25 score, from the exact-phrase query, and holding every content token (`all`). */
const QUERY_CHARS = 400, QUERY_TOKENS = 24
export interface KwHit { id: string; score: number; phrase: boolean; all?: boolean; /** distinct content terms the chunk holds */ n?: number }

const minmax = (xs: [string, number][]): Map<string, number> => {
  const lo = Math.min(...xs.map((x) => x[1])), hi = Math.max(...xs.map((x) => x[1]))
  return new Map(xs.map(([id, v]) => [id, hi > lo ? (v - lo) / (hi - lo) : 1]))
}
/** Weighted sum of min-max normalised scores, best first: 0.7 semantic + 0.3 keyword (keyword alone when `sem` is undefined), +1.2 for a phrase hit (above any non-phrase maximum of 1.1, so they always lead), +0.1 when every content token matched. */
export function combine(kw: KwHit[], sem?: [string, number][]): [string, number][] {
  const k = minmax(kw.map((x) => [x.id, x.score])), s = minmax(sem ?? []), by = new Map(kw.map((x) => [x.id, x])), out = new Map<string, number>()
  for (const id of new Set([...k.keys(), ...s.keys()])) {
    const h = by.get(id)
    out.set(id, (sem ? 0.7 * (s.get(id) ?? 0) + 0.3 * (k.get(id) ?? 0) : k.get(id) ?? 0) + (h?.phrase ? 1.2 : 0) + (h?.all ? 0.1 : 0))
  }
  return [...out].sort((a, b) => b[1] - a[1])
}

const normalize = (v: Float32Array): Float32Array => {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  return v.map((x) => x / n)
}
const toBlob = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)
const fromBlob = (b: Buffer) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
const STOP = new Set('the a an and or of to in on for with is are was were be been do does did what which who whom when where why how this that these those it its my our your their his her i we you they me us them can could should would will about from by as at into than then there here any some all not no if so up out have has had'.split(' '))
const likeEsc = (s: string) => s.replace(/[\\%_]/g, '\\$&')

interface OwnerCache { at: number; ids: string[]; kind: string[]; ref: string[]; title: string[]; mat: Float32Array }

export class RagStore {
  private cache = new Map<string, OwnerCache>()
  /** `active` says whether this store's embedder is the one the owner chose; an inactive store never writes or reads vectors. */
  constructor(private db: Database.Database, private embedder?: Embedder, private active: () => boolean = () => true, private reranker?: Reranker) { ensureRankColumns(db) }
  private get emb(): Embedder | undefined { return this.active() ? this.embedder : undefined }

  private drop(owner: string) { this.cache.delete(owner) }

  upsert(doc: RagDoc): void {
    const hash = sha(doc.title + '\0' + doc.text)
    const old = this.db.prepare('SELECT hash, owner, updated_at, importance, uses FROM rag_docs WHERE id = ?').get(doc.id) as { hash: string; owner: string; updated_at: number; importance: number; uses: number } | undefined
    if (old && old.hash === hash) {
      if (doc.updatedAt !== old.updated_at || doc.importance !== undefined || doc.uses !== undefined) this.db.prepare('UPDATE rag_docs SET updated_at = ?, importance = COALESCE(?, importance), uses = COALESCE(?, uses) WHERE id = ?').run(doc.updatedAt, doc.importance === undefined ? null : clamp01(doc.importance), doc.uses === undefined ? null : clampUses(doc.uses), doc.id)
      return
    }
    const kind = doc.chunker ?? (doc.kind === 'memory' ? 'memory' : doc.kind === 'meeting' ? 'transcript' : chunkKindOf(doc.title))
    const keep = new Map<string, { embedder: string; vec: Buffer }[]>() // unchanged chunks keep their vectors, whatever embedder holds them
    if (old) for (const r of this.db.prepare('SELECT c.hash, v.embedder, v.vec FROM rag_chunks c JOIN rag_vecs v ON v.chunk_id = c.id WHERE c.doc_id = ?').all(doc.id) as { hash: string; embedder: string; vec: Buffer }[]) keep.set(r.hash, [...(keep.get(r.hash) ?? []), r])
    this.db.transaction(() => {
      this.wipe(doc.id)
      this.db.prepare('INSERT INTO rag_docs(id, owner, kind, ref, title, hash, source, updated_at, state, fails, next_at, importance, uses) VALUES (?,?,?,?,?,?,?,?,?,0,NULL,?,?)').run(doc.id, doc.owner, doc.kind, doc.ref, doc.title, hash, doc.source ?? null, doc.updatedAt, 'queued', clamp01(doc.importance ?? old?.importance ?? 0), clampUses(doc.uses ?? old?.uses ?? 0))
      const ins = this.db.prepare('INSERT INTO rag_chunks(id, doc_id, n, text, meta, hash) VALUES (?,?,?,?,?,?)')
      const vec = this.db.prepare('INSERT OR REPLACE INTO rag_vecs(chunk_id, embedder, vec) VALUES (?,?,?)')
      const fts = this.db.prepare('INSERT INTO rag_fts(chunk_id, doc_id, text) VALUES (?,?,?)')
      chunk(kind, doc.title, doc.text).forEach((c, n) => {
        const id = `${doc.id}:${n}`, h = sha(doc.title + '\0' + c.text)
        ins.run(id, doc.id, n, c.text, JSON.stringify(c.meta), h)
        for (const k of keep.get(h) ?? []) vec.run(id, k.embedder, k.vec)
        fts.run(id, doc.id, c.text)
      })
    })()
    this.drop(doc.owner)
    if (old) this.drop(old.owner)
  }

  private wipe(docId: string) {
    this.db.prepare('DELETE FROM rag_fts WHERE doc_id = ?').run(docId)
    this.db.prepare('DELETE FROM rag_vecs WHERE chunk_id IN (SELECT id FROM rag_chunks WHERE doc_id = ?)').run(docId)
    this.db.prepare('DELETE FROM rag_chunks WHERE doc_id = ?').run(docId)
    this.db.prepare('DELETE FROM rag_docs WHERE id = ?').run(docId)
  }

  remove(docId: string): void {
    const r = this.db.prepare('SELECT owner FROM rag_docs WHERE id = ?').get(docId) as { owner: string } | undefined
    if (!r) return
    this.db.transaction(() => this.wipe(docId))()
    this.drop(r.owner)
  }

  removeOwner(owner: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM rag_fts WHERE doc_id IN (SELECT id FROM rag_docs WHERE owner = ?)').run(owner)
      this.db.prepare('DELETE FROM rag_vecs WHERE chunk_id IN (SELECT c.id FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE d.owner = ?)').run(owner)
      this.db.prepare('DELETE FROM rag_chunks WHERE doc_id IN (SELECT id FROM rag_docs WHERE owner = ?)').run(owner)
      this.db.prepare('DELETE FROM rag_docs WHERE owner = ?').run(owner)
    })()
    this.drop(owner)
  }

  /** Embed up to `limit` chunks of queued docs; returns how many. Without an embedder the docs are simply marked indexed (keyword mode). */
  async embedPending(limit: number): Promise<number> {
    if (!this.active()) return 0
    const emb = this.embedder
    if (!emb) { this.db.prepare("UPDATE rag_docs SET state = 'indexed' WHERE state = 'queued'").run(); return 0 }
    const now = Date.now()
    const rows = this.db.prepare("SELECT c.id, c.doc_id, c.text, d.title, d.owner FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE d.state = 'queued' AND (d.next_at IS NULL OR d.next_at <= ?) AND NOT EXISTS (SELECT 1 FROM rag_vecs v WHERE v.chunk_id = c.id AND v.embedder = ?) LIMIT ?").all(now, emb.id, limit) as { id: string; doc_id: string; text: string; title: string; owner: string }[]
    const set = this.db.prepare('INSERT OR REPLACE INTO rag_vecs(chunk_id, embedder, vec) VALUES (?,?,?)')
    // A failing batch backs its docs off (1 min, 5 min, 30 min) and after 3 fails parks them as 'failed' until their text changes.
    const fail = this.db.prepare("UPDATE rag_docs SET fails = fails + 1, next_at = ? + CASE MIN(fails, 2) WHEN 0 THEN 60000 WHEN 1 THEN 300000 ELSE 1800000 END, state = CASE WHEN fails + 1 >= 3 THEN 'failed' ELSE state END WHERE id = ?")
    let err: unknown
    const bad = new Set<string>()
    // A failed batch is retried chunk by chunk, so one bad document does not take its neighbours down.
    const run = async (b: typeof rows): Promise<void> => {
      try {
        const vs = await emb.embed(b.map((r) => docText(r.title, r.text)), 'document')
        if (!this.active()) return // the owner switched engines while this batch was in flight: its vectors belong to a retired index
        this.db.transaction(() => b.forEach((r, j) => set.run(r.id, emb.id, toBlob(normalize(vs[j]!)))))()
      } catch (e) {
        if (b.length > 1) { for (const r of b) await run([r]); return }
        err = e
        bad.add(b[0]!.doc_id)
      }
    }
    for (let i = 0; i < rows.length; i += BATCH) await run(rows.slice(i, i + BATCH))
    for (const d of bad) fail.run(now, d)
    for (const o of new Set(rows.map((r) => r.owner))) this.drop(o)
    this.db.prepare("UPDATE rag_docs SET state = 'indexed' WHERE state = 'queued' AND NOT EXISTS (SELECT 1 FROM rag_chunks c WHERE c.doc_id = rag_docs.id AND NOT EXISTS (SELECT 1 FROM rag_vecs v WHERE v.chunk_id = c.id AND v.embedder = ?))").run(emb.id)
    if (err) throw err
    return rows.length
  }

  /** This store's embedder became the active one: drop every other embedder's vectors (a fresh index, never mixed) and re-queue the docs it has not embedded yet (failed ones too). Returns whether anything is queued for it. Keyword search serves meanwhile. */
  reembed(): boolean {
    const emb = this.embedder?.id ?? null
    const r = this.db.transaction(() => {
      const gone = this.db.prepare('DELETE FROM rag_vecs WHERE embedder IS NOT ?').run(emb).changes
      const todo = emb ? this.db.prepare("UPDATE rag_docs SET state = 'queued', fails = 0, next_at = NULL WHERE state = 'indexed' AND EXISTS (SELECT 1 FROM rag_chunks c WHERE c.doc_id = rag_docs.id AND NOT EXISTS (SELECT 1 FROM rag_vecs v WHERE v.chunk_id = c.id AND v.embedder = ?))").run(emb).changes : 0
      const failed = gone || todo ? this.db.prepare("UPDATE rag_docs SET state = 'queued', fails = 0, next_at = NULL WHERE state = 'failed'").run().changes : 0
      return gone + todo + failed
    })()
    if (r) this.cache.clear()
    return r > 0
  }

  /** Give docs parked as 'failed' another round (attempts reset). The hourly sweep calls this once, so an outage heals without a hot loop; returns how many. */
  retryFailed(): number {
    const n = this.db.prepare("UPDATE rag_docs SET state = 'queued', fails = 0, next_at = NULL WHERE state = 'failed'").run().changes
    if (n) this.cache.clear()
    return n
  }

  /** Ids of indexed docs of one kind (the sweep drops the ones whose source is gone). */
  ids(kind: RagDoc['kind']): string[] { return (this.db.prepare('SELECT id FROM rag_docs WHERE kind = ?').all(kind) as { id: string }[]).map((r) => r.id) }

  /** Drop every doc that came from untrusted source `src`; returns the count. */
  removeSource(src: string): number {
    const ids = (this.db.prepare('SELECT id FROM rag_docs WHERE source = ?').all(src) as { id: string }[]).map((r) => r.id)
    for (const id of ids) this.remove(id)
    return ids.length
  }

  stats(): { docs: number; chunks: number; queued: number; failed: number; embedder?: string } {
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n
    return { docs: n('SELECT count(*) n FROM rag_docs'), chunks: n('SELECT count(*) n FROM rag_chunks'), queued: n("SELECT count(*) n FROM rag_docs WHERE state = 'queued'"), failed: n("SELECT count(*) n FROM rag_docs WHERE state = 'failed'"), embedder: this.embedder?.id }
  }

  /** WHERE fragment (aliases c, d) + params for the metadata filters. */
  private filter(o: SearchOpts): { sql: string; args: unknown[] } {
    const sql = ['d.owner IN (' + o.owners.map(() => '?').join(',') + ')'], args: unknown[] = [...o.owners]
    if (o.kinds?.length) { sql.push('d.kind IN (' + o.kinds.map(() => '?').join(',') + ')'); args.push(...o.kinds) }
    if (o.ref) { sql.push('d.ref = ?'); args.push(o.ref) }
    if (o.folder) { sql.push("lower(d.title) LIKE ? ESCAPE '\\'"); args.push(likeEsc(o.folder.toLowerCase().replace(/\/+$/, '')) + '/%') }
    return { sql: sql.join(' AND '), args }
  }

  private keyword(q: string, o: SearchOpts): KwHit[] {
    const f = this.filter(o)
    const raw = [...new Set(q.slice(0, QUERY_CHARS).toLowerCase().match(/[\p{L}\p{N}_]+/gu)?.filter((t) => t.length >= 2) ?? [])].slice(0, QUERY_TOKENS) // a pasted document is not a query: the FTS terms stay few and the event loop free
    const content = raw.filter((t) => !STOP.has(t)), toks = content.length ? content : raw // stopwords only match noise; keep them for the exact phrase
    const quote = (s: string) => `"${s.replace(/"/g, '""')}"`
    const run = (match: string) => (this.db.prepare(`SELECT f.chunk_id AS id, -bm25(rag_fts) AS score FROM rag_fts f JOIN rag_chunks c ON c.id = f.chunk_id JOIN rag_docs d ON d.id = c.doc_id WHERE rag_fts MATCH ? AND ${f.sql} ORDER BY bm25(rag_fts) LIMIT ${TOP}`).all(match, ...f.args) as { id: string; score: number }[])
    try {
      if (!toks.length) throw new Error('no tokens')
      const any = run(toks.map(quote).join(' OR '))
      const phrase = raw.length > 1 ? run(quote(raw.join(' '))) : []
      const all = new Set(content.length > 1 ? run(content.slice(0, 6).map(quote).join(' AND ')).map((r) => r.id) : [])
      const ph = new Set(phrase.map((r) => r.id)), seen = new Set<string>()
      const top = [...phrase, ...any].filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, TOP)
      const text = new Map((this.db.prepare(`SELECT id, lower(text) AS t FROM rag_chunks WHERE id IN (${top.map(() => '?').join(',')})`).all(...top.map((r) => r.id)) as { id: string; t: string }[]).map((r) => [r.id, r.t]))
      return top.map((r) => ({ id: r.id, score: r.score, phrase: ph.has(r.id), n: toks.filter((t) => text.get(r.id)?.includes(t)).length, ...(all.has(r.id) ? { all: true } : {}) }))
    } catch {
      const words = toks.length ? toks : [q.trim().toLowerCase()]
      const cond = words.map(() => "lower(c.text) LIKE ? ESCAPE '\\'").join(' OR ')
      return (this.db.prepare(`SELECT c.id FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE (${cond}) AND ${f.sql} LIMIT ${TOP}`).all(...words.map((w) => `%${likeEsc(w)}%`), ...f.args) as { id: string }[]).map((r) => ({ id: r.id, score: 1, phrase: false }))
    }
  }

  private load(owner: string, emb: Embedder): OwnerCache {
    const dims = emb.dims
    const hit = this.cache.get(owner)
    if (hit) return hit
    const rows = (this.db.prepare('SELECT c.id, d.kind, d.ref, d.title, v.vec FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id JOIN rag_vecs v ON v.chunk_id = c.id AND v.embedder = ? WHERE d.owner = ?').all(emb.id, owner) as { id: string; kind: string; ref: string; title: string; vec: Buffer }[]).filter((r) => r.vec.length === dims * 4)
    const mat = new Float32Array(rows.length * dims)
    rows.forEach((r, i) => mat.set(fromBlob(r.vec), i * dims))
    const c = { at: Date.now(), ids: rows.map((r) => r.id), kind: rows.map((r) => r.kind), ref: rows.map((r) => r.ref), title: rows.map((r) => r.title), mat }
    this.cache.set(owner, c)
    return c
  }

  private async semantic(q: string, o: SearchOpts): Promise<[string, number][]> {
    const emb = this.emb!, d = emb.dims
    if (emb.ready && !emb.ready()) throw new Error('embedder not ready') // caught in search: keyword-only
    const qv = normalize((await emb.embed([queryText(q)], 'query', { signal: o.signal }))[0]!)
    const scored: [string, number][] = []
    for (const owner of o.owners) {
      const c = this.load(owner, emb)
      for (let i = 0; i < c.ids.length; i++) {
        if (o.kinds?.length && !o.kinds.includes(c.kind[i] as RagDoc['kind'])) continue
        if (o.ref && c.ref[i] !== o.ref) continue
        if (o.folder && !c.title[i]!.toLowerCase().startsWith(o.folder.toLowerCase().replace(/\/+$/, '') + '/')) continue
        let s = 0
        for (let j = 0, base = i * d; j < d; j++) s += c.mat[base + j]! * qv[j]!
        scored.push([c.ids[i]!, s])
      }
    }
    return scored.filter((x) => x[1] >= emb.minSim).sort((a, b) => b[1] - a[1]).slice(0, TOP)
  }

  async search(q: string, o: SearchOpts): Promise<RagHit[]> {
    if (!q.trim()) throw new Error('search: empty query')
    o.signal?.throwIfAborted()
    if (!o.owners.length) return []
    const kwList = o.only === 'semantic' ? [] : this.keyword(q, o), sims = new Map<string, number>()
    let semList: [string, number][] | undefined
    if (this.emb && o.only !== 'keyword') {
      try { const sem = await this.semantic(q, o); for (const [id, s] of sem) sims.set(id, s); semList = sem } catch (e) { o.signal?.throwIfAborted(); void e } // embedder down: keyword results only
    }
    o.signal?.throwIfAborted()
    const fused = combine(kwList, semList)
    if (!fused.length) return []
    const rows = this.db.prepare(`SELECT c.id, c.text, c.meta, d.id AS doc_id, d.owner, d.kind, d.ref, d.title, d.source, d.updated_at, d.importance, d.uses FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE c.id IN (${fused.map(() => '?').join(',')})`).all(...fused.map((f) => f[0])) as { id: string; text: string; meta: string; doc_id: string; owner: string; kind: string; ref: string; title: string; source: string | null; updated_at: number; importance: number; uses: number }[]
    const byId = new Map(rows.map((r) => [r.id, r]))
    let ranked = fused.map(([id, score]) => {
      const r = byId.get(id)
      return [id, score + (r ? rankBoost({ updatedAt: r.updated_at, importance: r.importance, uses: r.uses }) : 0)] as [string, number]
    }).sort((a, b) => b[1] - a[1])
    if (this.reranker) {
      const present = ranked.filter(([id]) => byId.has(id))
      const head = present.slice(0, RERANK_TOP), headIds = new Set(head.map(([id]) => id)), tail = ranked.filter(([id]) => !headIds.has(id))
      if (head.length > 1) {
        try {
          const scores = await this.reranker(q, head.map(([id]) => byId.get(id)!.text), o.signal)
          if (scores && scores.length === head.length && scores.every((n) => Number.isFinite(n))) ranked = [...head.map(([id], i) => [id, scores[i]!] as [string, number]).sort((a, b) => b[1] - a[1]), ...tail]
        } catch (e) { if (o.signal?.aborted) throw e } // model missing or the process failed: fusion order stands
      }
    }
    const kw = new Map(kwList.map((x) => [x.id, x])), bar = (this.embedder?.minSim ?? 0) + 0.08, per = new Map<string, number>(), hits: RagHit[] = []
    for (const [id, score] of ranked) {
      const r = byId.get(id)
      if (!r || (per.get(r.doc_id) ?? 0) >= PER_DOC) continue
      per.set(r.doc_id, (per.get(r.doc_id) ?? 0) + 1)
      const sim = sims.get(id), k = kw.get(id), isKw = !!k, kwStrong = !!k && (k.phrase || !!k.all || (k.n ?? 0) >= 2) // one shared word is not a match: the keyword query is an OR of every term
      hits.push({ docId: r.doc_id, owner: r.owner, kind: r.kind, ref: r.ref, title: r.title, chunk: r.text, meta: JSON.parse(r.meta) as Record<string, unknown>, score, ...(r.source ? { source: r.source } : {}), ...(sim !== undefined ? { sim } : {}), ...(isKw ? { kw: true } : {}), strong: kwStrong || (sim ?? 0) >= bar })
      if (hits.length >= (o.k ?? 10)) break
    }
    const used = [...new Set(hits.filter((h) => h.kind === 'memory').map((h) => h.docId))]
    if (used.length) this.db.prepare(`UPDATE rag_docs SET uses = uses + 1 WHERE id IN (${used.map(() => '?').join(',')})`).run(...used)
    return hits
  }
}
