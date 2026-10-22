import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { RagDoc, RagHit } from '../../slots.js'
import { chunk, chunkKindOf } from './chunk.js'

export const RAG_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS rag_docs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL, hash TEXT NOT NULL, embedder TEXT, source TEXT, updated_at INTEGER NOT NULL, state TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, next_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS rag_docs_owner ON rag_docs(owner, kind)`,
  `CREATE TABLE IF NOT EXISTS rag_chunks(id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, n INTEGER NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL, hash TEXT NOT NULL, vec BLOB)`,
  `CREATE INDEX IF NOT EXISTS rag_chunks_doc ON rag_chunks(doc_id, n)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS rag_fts USING fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text, tokenize='porter unicode61')`,
]

/** The embedder applies its own task prompts (EmbeddingGemma: `task: search result | query: ...`); the store passes `docText` / `queryText`. */
export interface Embedder { id: string; dims: number; embed(texts: string[], kind: 'query' | 'document'): Promise<Float32Array[]> }
export const docText = (title: string, chunkText: string) => `title: ${title || 'none'} | text: ${chunkText}`
export const queryText = (q: string) => q

export interface SearchOpts { owners: string[]; kinds?: RagDoc['kind'][]; ref?: string; folder?: string; k?: number; signal?: AbortSignal }

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const RRF_K = 60, TOP = 50, PER_DOC = 3, BATCH = 16

/** Reciprocal rank fusion over ranked id lists; best first. */
export function fuse(lists: string[][], k = RRF_K): [string, number][] {
  const score = new Map<string, number>()
  for (const l of lists) l.forEach((id, r) => score.set(id, (score.get(id) ?? 0) + 1 / (k + r + 1)))
  return [...score].sort((a, b) => b[1] - a[1])
}

const normalize = (v: Float32Array): Float32Array => {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  return v.map((x) => x / n)
}
const toBlob = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)
const fromBlob = (b: Buffer) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
const likeEsc = (s: string) => s.replace(/[\\%_]/g, '\\$&')

interface OwnerCache { at: number; ids: string[]; kind: string[]; ref: string[]; title: string[]; mat: Float32Array }

export class RagStore {
  private cache = new Map<string, OwnerCache>()
  constructor(private db: Database.Database, private embedder?: Embedder) {}

  private drop(owner: string) { this.cache.delete(owner) }

  upsert(doc: RagDoc): void {
    const hash = sha(doc.title + '\0' + doc.text), emb = this.embedder?.id ?? null
    const old = this.db.prepare('SELECT hash, embedder, owner FROM rag_docs WHERE id = ?').get(doc.id) as { hash: string; embedder: string | null; owner: string } | undefined
    if (old && old.hash === hash && old.embedder === emb) return
    const kind = doc.chunker ?? (doc.kind === 'memory' ? 'memory' : doc.kind === 'meeting' ? 'transcript' : chunkKindOf(doc.title))
    const keep = new Map<string, Buffer>()
    if (old && old.embedder === emb) for (const r of this.db.prepare('SELECT hash, vec FROM rag_chunks WHERE doc_id = ? AND vec IS NOT NULL').all(doc.id) as { hash: string; vec: Buffer }[]) keep.set(r.hash, r.vec)
    this.db.transaction(() => {
      this.wipe(doc.id)
      this.db.prepare('INSERT INTO rag_docs(id, owner, kind, ref, title, hash, embedder, source, updated_at, state) VALUES (?,?,?,?,?,?,?,?,?,?)').run(doc.id, doc.owner, doc.kind, doc.ref, doc.title, hash, emb, doc.source ?? null, doc.updatedAt, 'queued')
      const ins = this.db.prepare('INSERT INTO rag_chunks(id, doc_id, n, text, meta, hash, vec) VALUES (?,?,?,?,?,?,?)')
      const fts = this.db.prepare('INSERT INTO rag_fts(chunk_id, doc_id, text) VALUES (?,?,?)')
      chunk(kind, doc.title, doc.text).forEach((c, n) => {
        const id = `${doc.id}:${n}`, h = sha(doc.title + '\0' + c.text)
        ins.run(id, doc.id, n, c.text, JSON.stringify(c.meta), h, keep.get(h) ?? null)
        fts.run(id, doc.id, c.text)
      })
    })()
    this.drop(doc.owner)
    if (old) this.drop(old.owner)
  }

  private wipe(docId: string) {
    this.db.prepare('DELETE FROM rag_fts WHERE doc_id = ?').run(docId)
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
      this.db.prepare('DELETE FROM rag_chunks WHERE doc_id IN (SELECT id FROM rag_docs WHERE owner = ?)').run(owner)
      this.db.prepare('DELETE FROM rag_docs WHERE owner = ?').run(owner)
    })()
    this.drop(owner)
  }

  /** Embed up to `limit` chunks of queued docs; returns how many. Without an embedder the docs are simply marked indexed (keyword mode). */
  async embedPending(limit: number): Promise<number> {
    const emb = this.embedder
    if (!emb) { this.db.prepare("UPDATE rag_docs SET state = 'indexed' WHERE state = 'queued'").run(); return 0 }
    const rows = this.db.prepare("SELECT c.id, c.text, d.title, d.owner FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE d.state = 'queued' AND c.vec IS NULL LIMIT ?").all(limit) as { id: string; text: string; title: string; owner: string }[]
    const set = this.db.prepare('UPDATE rag_chunks SET vec = ? WHERE id = ?')
    for (let i = 0; i < rows.length; i += BATCH) {
      const b = rows.slice(i, i + BATCH)
      const vs = await emb.embed(b.map((r) => docText(r.title, r.text)), 'document')
      this.db.transaction(() => b.forEach((r, j) => set.run(toBlob(normalize(vs[j]!)), r.id)))()
    }
    for (const o of new Set(rows.map((r) => r.owner))) this.drop(o)
    this.db.prepare("UPDATE rag_docs SET state = 'indexed' WHERE state = 'queued' AND NOT EXISTS (SELECT 1 FROM rag_chunks c WHERE c.doc_id = rag_docs.id AND c.vec IS NULL)").run()
    return rows.length
  }

  stats(): { docs: number; chunks: number; queued: number; embedder?: string } {
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n
    return { docs: n('SELECT count(*) n FROM rag_docs'), chunks: n('SELECT count(*) n FROM rag_chunks'), queued: n("SELECT count(*) n FROM rag_docs WHERE state = 'queued'"), embedder: this.embedder?.id }
  }

  /** WHERE fragment (aliases c, d) + params for the metadata filters. */
  private filter(o: SearchOpts): { sql: string; args: unknown[] } {
    const sql = ['d.owner IN (' + o.owners.map(() => '?').join(',') + ')'], args: unknown[] = [...o.owners]
    if (o.kinds?.length) { sql.push('d.kind IN (' + o.kinds.map(() => '?').join(',') + ')'); args.push(...o.kinds) }
    if (o.ref) { sql.push('d.ref = ?'); args.push(o.ref) }
    if (o.folder) { sql.push("lower(d.title) LIKE ? ESCAPE '\\'"); args.push(likeEsc(o.folder.toLowerCase().replace(/\/+$/, '')) + '/%') }
    return { sql: sql.join(' AND '), args }
  }

  private keyword(q: string, o: SearchOpts): string[] {
    const f = this.filter(o)
    const toks = [...new Set(q.toLowerCase().match(/[\p{L}\p{N}_]+/gu)?.filter((t) => t.length >= 2) ?? [])]
    const quote = (s: string) => `"${s.replace(/"/g, '""')}"`
    const run = (match: string) => (this.db.prepare(`SELECT f.chunk_id AS id FROM rag_fts f JOIN rag_chunks c ON c.id = f.chunk_id JOIN rag_docs d ON d.id = c.doc_id WHERE rag_fts MATCH ? AND ${f.sql} ORDER BY bm25(rag_fts) LIMIT ${TOP}`).all(match, ...f.args) as { id: string }[]).map((r) => r.id)
    try {
      if (!toks.length) throw new Error('no tokens')
      const any = run(toks.map(quote).join(' OR '))
      const phrase = toks.length > 1 ? run(quote(toks.join(' '))) : []
      return [...new Set([...phrase, ...any])].slice(0, TOP)
    } catch {
      const words = toks.length ? toks : [q.trim().toLowerCase()]
      const cond = words.map(() => "lower(c.text) LIKE ? ESCAPE '\\'").join(' OR ')
      return (this.db.prepare(`SELECT c.id FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE (${cond}) AND ${f.sql} LIMIT ${TOP}`).all(...words.map((w) => `%${likeEsc(w)}%`), ...f.args) as { id: string }[]).map((r) => r.id)
    }
  }

  private load(owner: string, dims: number): OwnerCache {
    const hit = this.cache.get(owner)
    if (hit) return hit
    const rows = (this.db.prepare('SELECT c.id, d.kind, d.ref, d.title, c.vec FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE d.owner = ? AND c.vec IS NOT NULL').all(owner) as { id: string; kind: string; ref: string; title: string; vec: Buffer }[]).filter((r) => r.vec.length === dims * 4)
    const mat = new Float32Array(rows.length * dims)
    rows.forEach((r, i) => mat.set(fromBlob(r.vec), i * dims))
    const c = { at: Date.now(), ids: rows.map((r) => r.id), kind: rows.map((r) => r.kind), ref: rows.map((r) => r.ref), title: rows.map((r) => r.title), mat }
    this.cache.set(owner, c)
    return c
  }

  private async semantic(q: string, o: SearchOpts): Promise<string[]> {
    const emb = this.embedder!, d = emb.dims
    const qv = normalize((await emb.embed([queryText(q)], 'query'))[0]!)
    const scored: [string, number][] = []
    for (const owner of o.owners) {
      const c = this.load(owner, d)
      for (let i = 0; i < c.ids.length; i++) {
        if (o.kinds?.length && !o.kinds.includes(c.kind[i] as RagDoc['kind'])) continue
        if (o.ref && c.ref[i] !== o.ref) continue
        if (o.folder && !c.title[i]!.toLowerCase().startsWith(o.folder.toLowerCase().replace(/\/+$/, '') + '/')) continue
        let s = 0
        for (let j = 0, base = i * d; j < d; j++) s += c.mat[base + j]! * qv[j]!
        scored.push([c.ids[i]!, s])
      }
    }
    return scored.sort((a, b) => b[1] - a[1]).slice(0, TOP).map((x) => x[0])
  }

  async search(q: string, o: SearchOpts): Promise<RagHit[]> {
    if (!q.trim()) throw new Error('search: empty query')
    o.signal?.throwIfAborted()
    if (!o.owners.length) return []
    const lists = [this.keyword(q, o)]
    if (this.embedder) {
      try { lists.push(await this.semantic(q, o)) } catch (e) { o.signal?.throwIfAborted(); void e } // embedder down: keyword results only
    }
    o.signal?.throwIfAborted()
    const fused = fuse(lists)
    if (!fused.length) return []
    const rows = this.db.prepare(`SELECT c.id, c.text, c.meta, d.id AS doc_id, d.owner, d.kind, d.ref, d.title, d.source FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id WHERE c.id IN (${fused.map(() => '?').join(',')})`).all(...fused.map((f) => f[0])) as { id: string; text: string; meta: string; doc_id: string; owner: string; kind: string; ref: string; title: string; source: string | null }[]
    const byId = new Map(rows.map((r) => [r.id, r]))
    const per = new Map<string, number>(), hits: RagHit[] = []
    for (const [id, score] of fused) {
      const r = byId.get(id)
      if (!r || (per.get(r.doc_id) ?? 0) >= PER_DOC) continue
      per.set(r.doc_id, (per.get(r.doc_id) ?? 0) + 1)
      hits.push({ docId: r.doc_id, owner: r.owner, kind: r.kind, ref: r.ref, title: r.title, chunk: r.text, meta: JSON.parse(r.meta) as Record<string, unknown>, score, ...(r.source ? { source: r.source } : {}) })
      if (hits.length >= (o.k ?? 10)) break
    }
    return hits
  }
}
