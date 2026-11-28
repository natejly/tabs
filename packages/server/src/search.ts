import path from 'node:path'
import type { Canvas, LibraryDocument, SearchHit, Task } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { log } from './log.js'
import { mergeLibrary } from './library.js'
import { files } from './plugins/files/tools.js'
import { engineCold, type RagHit } from './slots.js'
import { errMsg } from './util.js'

const PER = 8

const wordsOf = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)

const has = (text: string, words: string[]): boolean => {
  const t = text.toLowerCase()
  return words.every((w) => t.includes(w))
}

/** Short excerpt around the first query word. */
export function snippet(text: string, word: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const i = flat.toLowerCase().indexOf(word.toLowerCase())
  const start = Math.max(0, i < 0 ? 0 : i - 28)
  const cut = flat.slice(start, start + 90)
  return `${start > 0 ? '…' : ''}${cut}${start + 90 < flat.length ? '…' : ''}`
}

/** Reciprocal rank fusion of ranked lists: a hit's score is the sum of 1/(k+rank+1) over the lists holding it. Deduped by kind:id, ties keep first-seen order. */
export function rrf(lists: SearchHit[][], k = 60): SearchHit[] {
  const acc = new Map<string, { hit: SearchHit; score: number }>()
  for (const l of lists) l.forEach((hit, rank) => {
    const key = `${hit.kind}:${hit.id}`, cur = acc.get(key)
    if (cur) cur.score += 1 / (k + rank + 1)
    else acc.set(key, { hit, score: 1 / (k + rank + 1) })
  })
  return [...acc.values()].sort((a, b) => b.score - a.score).map((x) => x.hit)
}

/** Vector-only retrieval over files, memory and meetings, as one ranked list. Any failure (no provider, cold local engine, slow, no embedder) -> []. */
async function semanticHits(ctx: Ctx, q: string, word: string): Promise<SearchHit[]> {
  if (ctx.slots.chosen('retrieval') === 'keyword') return []
  if (engineCold(ctx)) return []
  let hits: RagHit[]
  const ac = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timed = new Promise<never>((_, reject) => { timer = setTimeout(() => { ac.abort(); reject(new Error('search timed out')) }, 1500) })
    hits = await Promise.race([ctx.slots.get('retrieval').search(q, { owners: [...ctx.agents.list().map((a) => a.id), 'owner'], kinds: ['file', 'memory'], k: 16, signal: ac.signal, only: 'semantic' }), timed])
  } catch { return [] } finally { clearTimeout(timer) }
  // ponytail: meetings are not Library items (no id/open shape to match), so they stay out of ⌘K until they have one.
  return hits.flatMap((h): SearchHit[] => {
    if (h.kind === 'memory') return [{ kind: 'memory', id: h.ref, title: snippet(h.chunk, word), detail: h.owner === 'owner' ? 'Shared memory' : ctx.agents.get(h.owner)?.name ?? 'Memory', agentId: h.owner === 'owner' ? undefined : h.owner }]
    const f = h.kind === 'file' ? files(ctx).get(h.ref) : undefined
    return f ? [{ kind: 'file', id: f.id, title: f.path ?? f.name, agentId: f.agentId, fileType: 'file', version: f.version, detail: snippet(h.chunk, word) }] : []
  })
}

/** Chats (name + message text), library files, other library items, tasks, routines, and each plugin's `search`, fused by RRF. `semantic` adds vector hits (files, memory) as one more list. Empty query -> []. */
const STATUS_WORD: Record<string, string> = { running: 'running', done: 'finished', failed: 'failed', cancelled: 'stopped' }
/** "Coding session · finished · Bot 02 · r5-repo": what it was, how it ended, whose, where. */
const taskDetail = (ctx: Ctx, t: Task): string => [t.kind === 'cli' ? 'Coding session' : t.kind === 'subagent' ? 'Helper' : 'Task', STATUS_WORD[t.status] ?? t.status, ctx.agents.get(t.agentId)?.name, t.cwd ? path.basename(t.cwd) : undefined].filter(Boolean).join(' · ')

export async function searchAll(ctx: Ctx, raw: string, o: { semantic?: boolean } = {}): Promise<SearchHit[]> {
  const q = raw.trim().slice(0, 200)
  const words = wordsOf(q)
  if (!words.length) return []
  const lists: SearchHit[][] = []
  const agents = ctx.agents.list()
  const nameOf = new Map(agents.map((a) => [a.id, a.name]))
  const word = words[0]!
  const sem = o.semantic ? semanticHits(ctx, q, word) : undefined

  const names: SearchHit[] = []
  for (const a of agents) if (names.length < PER && has(a.name, words)) names.push({ kind: 'chat', id: a.id, title: a.name, agentId: a.id })
  lists.push(names)
  lists.push(ctx.tx.searchText(q, PER).map((e) => {
    const text = e.body.kind === 'user_message' || e.body.kind === 'assistant_text' ? e.body.text : ''
    return { kind: 'chat', id: e.entryId, title: nameOf.get(e.agentId) ?? 'Chat', detail: snippet(text, word), agentId: e.agentId, entryId: e.entryId }
  }))

  const docs: SearchHit[] = []
  for (const d of ctx.store<LibraryDocument>('documents').list()) {
    if (docs.length >= PER) break
    if (has(`${d.title}\n${d.content}`, words)) docs.push({ kind: 'file', id: d.id, title: d.title, detail: has(d.title, words) ? 'Doc' : snippet(d.content, word), fileType: 'doc' })
  }
  lists.push(docs)
  const canv: SearchHit[] = []
  for (const c of ctx.store<Canvas>('canvases').list()) {
    if (canv.length >= PER) break
    const plain = c.html.replace(/<[^>]+>/g, ' ')
    if (has(`${c.title}\n${plain}`, words)) canv.push({
      kind: 'file', id: c.id, title: c.title, agentId: c.agentId, fileType: 'canvas', version: c.version,
      detail: has(c.title, words) ? 'Canvas' : snippet(plain, word),
    })
  }
  lists.push(canv)

  const fl: SearchHit[] = []
  for (const f of files(ctx).meta()) { // meta() blanks text, so read the body only when the label misses
    if (fl.length >= PER) break
    const label = f.path ?? f.name
    // ponytail: reads each non-matching file per search; move file bodies into FTS if the file count grows
    const text = has(label, words) ? '' : files(ctx).get(f.id)?.text ?? ''
    if (has(`${label}\n${text.slice(0, 500)}`, words)) fl.push({
      kind: 'file', id: f.id, title: label, agentId: f.agentId, fileType: 'file', version: f.version,
      detail: has(label, words) ? 'File' : snippet(text, word),
    })
  }
  lists.push(fl)

  const ts: SearchHit[] = []
  for (const t of ctx.tasks.list()) {
    if (ts.length >= PER) break
    // A stopped coding session is still a session worth finding; other cancelled jobs are noise.
    if ((t.status !== 'cancelled' || t.kind === 'cli') && has(`${t.title}\n${t.result ?? ''}`, words)) ts.push({ kind: 'task', id: t.id, title: t.title, detail: taskDetail(ctx, t), agentId: t.agentId })
  }
  lists.push(ts)

  const rs: SearchHit[] = []
  for (const r of ctx.scheduler.list()) {
    if (rs.length >= PER) break
    if (r.internal) continue
    if (has(`${r.name}\n${r.prompt}`, words)) rs.push({ kind: 'routine', id: r.id, title: r.name, agentId: r.agentId, detail: has(r.name, words) ? undefined : snippet(r.prompt, word) })
  }
  lists.push(rs)

  lists.push(mergeLibrary(ctx, { q, limit: 500 }).items.filter((x) => x.kind !== 'doc' && x.kind !== 'canvas' && x.kind !== 'file').slice(0, PER)
    .map((i) => ({ kind: 'library', id: i.id, title: i.title, detail: i.match ?? i.kind, agentId: i.agentId, open: i.open, external: i.external })))
  lists.push(...await Promise.all(ctx.plugins.list().filter((m) => m.search && !ctx.plugins.isOff(m.id)).map(async (m) => {
    try { return await m.search!(ctx, q) } catch (e) { log.error('plugin', `[plugin ${m.id}] search failed: ${errMsg(e)}`); return [] }
  })))
  if (sem) lists.push(await sem)
  return rrf(lists)
}
