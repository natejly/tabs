import type { Canvas, LibraryDocument, SearchHit } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { log } from './log.js'
import { mergeLibrary } from './plugins/core/library.js'
import { files } from './plugins/files/tools.js'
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

/** Chats (name + message text), library files, other library items, tasks, routines, and each plugin's `search`. Empty query -> []. */
export async function searchAll(ctx: Ctx, raw: string): Promise<SearchHit[]> {
  const q = raw.trim().slice(0, 200)
  const words = wordsOf(q)
  if (!words.length) return []
  const hits: SearchHit[] = []
  const agents = ctx.agents.list()
  const nameOf = new Map(agents.map((a) => [a.id, a.name]))
  const word = words[0]!

  let n = 0
  for (const a of agents) {
    if (n >= PER) break
    if (!has(a.name, words)) continue
    n++
    hits.push({ kind: 'chat', id: a.id, title: a.name, agentId: a.id })
  }
  for (const e of ctx.tx.searchText(q, PER)) {
    const text = e.body.kind === 'user_message' || e.body.kind === 'assistant_text' ? e.body.text : ''
    hits.push({ kind: 'chat', id: e.entryId, title: nameOf.get(e.agentId) ?? 'Chat', detail: snippet(text, word), agentId: e.agentId, entryId: e.entryId })
  }

  n = 0
  for (const d of ctx.store<LibraryDocument>('documents').list()) {
    if (n >= PER) break
    if (!has(`${d.title}\n${d.content}`, words)) continue
    n++
    hits.push({ kind: 'file', id: d.id, title: d.title, detail: has(d.title, words) ? 'Doc' : snippet(d.content, word), fileType: 'doc' })
  }
  for (const c of ctx.store<Canvas>('canvases').list()) {
    if (n >= PER) break
    const plain = c.html.replace(/<[^>]+>/g, ' ')
    if (!has(`${c.title}\n${plain}`, words)) continue
    n++
    hits.push({
      kind: 'file', id: c.id, title: c.title, agentId: c.agentId, fileType: 'canvas', version: c.version,
      detail: has(c.title, words) ? 'Canvas' : snippet(plain, word),
    })
  }

  n = 0
  for (const f of files(ctx).meta()) {
    if (n >= PER) break
    const label = f.path ?? f.name
    if (!has(`${label}\n${f.text.slice(0, 500)}`, words)) continue
    n++
    hits.push({
      kind: 'file', id: f.id, title: label, agentId: f.agentId, fileType: 'file', version: f.version,
      detail: has(label, words) ? 'File' : snippet(f.text, word),
    })
  }

  n = 0
  for (const t of ctx.tasks.list()) {
    if (n >= PER) break
    if (t.status === 'cancelled') continue
    if (!has(`${t.title}\n${t.result ?? ''}`, words)) continue
    n++
    hits.push({ kind: 'task', id: t.id, title: t.title, detail: t.status, agentId: t.agentId })
  }

  n = 0
  for (const r of ctx.scheduler.list()) {
    if (n >= PER) break
    if (!has(`${r.name}\n${r.prompt}`, words)) continue
    n++
    hits.push({ kind: 'routine', id: r.id, title: r.name, agentId: r.agentId, detail: has(r.name, words) ? undefined : snippet(r.prompt, word) })
  }

  for (const i of mergeLibrary(ctx, { q, limit: 500 }).items.filter((x) => x.kind !== 'doc' && x.kind !== 'canvas' && x.kind !== 'file').slice(0, PER)) {
    hits.push({ kind: 'library', id: i.id, title: i.title, detail: i.match ?? i.kind, agentId: i.agentId, open: i.open, external: i.external })
  }
  const more = await Promise.all(ctx.plugins.list().filter((m) => m.search && !ctx.plugins.isOff(m.id)).map(async (m) => {
    try { return await m.search!(ctx, q) } catch (e) { log.error('plugin', `[plugin ${m.id}] search failed: ${errMsg(e)}`); return [] }
  }))
  return [...hits, ...more.flat()]
}
