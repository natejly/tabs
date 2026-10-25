import { log } from '../../log.js';
import type { LibraryItem, LibraryKind, LibraryPage } from '@boathouse/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'

export const KINDS: LibraryKind[] = ['doc', 'canvas', 'file', 'upload', 'code', 'google']
export interface LibraryQuery { kind?: string; agentId?: string; author?: string; q?: string; limit?: number; offset?: number }

/** The line of `text` holding the first match, trimmed: what the Library shows under a row found by its content. */
const snippet = (text: string, q: string): string => {
  const at = text.toLowerCase().indexOf(q)
  const start = text.lastIndexOf('\n', at) + 1, end = text.indexOf('\n', at)
  const line = text.slice(start, end < 0 ? undefined : end).trim()
  return line.length > 200 ? `${line.slice(0, 200)}…` : line
}

/** Every active plugin's `library` items in one list, filtered and newest first. Search matches the title and, where a plugin offers it, the text. */
export function mergeLibrary(ctx: Ctx, f: LibraryQuery): LibraryPage {
  const q = f.q?.trim().toLowerCase()
  const all: LibraryItem[] = []
  for (const m of ctx.plugins.list()) {
    if (!m.library || ctx.plugins.isOff(m.id)) continue
    try {
      for (const { text, ...item } of m.library(ctx, { agentId: f.agentId })) {
        if (f.kind && item.kind !== f.kind) continue
        if (f.agentId && item.agentId && item.agentId !== f.agentId) continue
        if (f.agentId && !item.agentId) continue
        if (f.author && item.author !== f.author) continue
        if (q && !item.title.toLowerCase().includes(q) && !text?.toLowerCase().includes(q)) continue
        const clip = text?.replace(/\s+/g, ' ').trim().slice(0, 160)
        const row = clip ? { ...item, preview: clip } : item
        all.push(q && text && !item.title.toLowerCase().includes(q) ? { ...row, match: snippet(text, q) } : row)
      }
    } catch (e) {
      log.error('plugin', `[plugin ${m.id}] library failed: ${errMsg(e)}`)
    }
  }
  all.sort((a, b) => b.updatedAt - a.updatedAt)
  const offset = Math.max(0, f.offset ?? 0)
  return { items: all.slice(offset, offset + Math.min(Math.max(f.limit ?? 200, 1), 500)), total: all.length }
}

export function libraryRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/library', (c) => {
    const n = (k: string) => (c.req.query(k) ? Number(c.req.query(k)) : undefined)
    return c.json(mergeLibrary(ctx, {
      kind: c.req.query('kind') || undefined, agentId: c.req.query('agentId') || undefined, author: c.req.query('author') || undefined,
      q: c.req.query('q') || undefined, limit: n('limit'), offset: n('offset'),
    }))
  })
}
