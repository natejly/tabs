import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonApp } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError } from '../../util.js'
import { files } from '../files/tools.js'
import { mem } from '../optmem/optmem.js'
import { announce, crews } from './store.js'

const key = (id: string) => `archive:routines:${id}`

/** Archive keeps everything, hides the Bot from the rail and default search, and stops its routines (the ones it stopped come back with it). */
export function setArchived(ctx: Ctx, id: string, archived: boolean): { routines: { id: string; name: string }[] } {
  const a = ctx.agents.get(id)
  if (!a || a.isMain) throw new HttpError(a ? 400 : 404, a ? 'The main Bot cannot be archived' : 'No such Bot')
  if (archived) {
    const active = ctx.scheduler.list(id).filter((r) => !r.paused)
    for (const r of active) ctx.scheduler.update(r.id, { paused: true })
    kvSet(ctx.db, key(id), JSON.stringify(active.map((r) => r.id)))
    ctx.loop.interrupt(id)
    ctx.agents.update(id, { archived: true })
    ctx.audit.log('bot_archived', id, { routines: active.length })
    announce(ctx)
    return { routines: active.map((r) => ({ id: r.id, name: r.name })) }
  }
  const back: string[] = JSON.parse(kvGet(ctx.db, key(id)) ?? '[]')
  const resumed = ctx.scheduler.list(id).filter((r) => back.includes(r.id))
  for (const r of resumed) ctx.scheduler.update(r.id, { paused: false })
  kvSet(ctx.db, key(id), '[]')
  ctx.agents.update(id, { archived: false })
  ctx.agents.touch(id) // brought back: it starts a new 7 days in Recent
  ctx.audit.log('bot_unarchived', id, { routines: resumed.length })
  announce(ctx)
  return { routines: resumed.map((r) => ({ id: r.id, name: r.name })) }
}

/**
 * Fold `from` into `into`: its files, routines and memories move across, it takes its crew seats, and it is archived (its chat history stays).
 */
export function mergeBot(ctx: Ctx, from: string, into: string): { files: number; routines: number; memories: number } {
  const a = ctx.agents.get(from), b = ctx.agents.get(into)
  if (!a || !b) throw new HttpError(404, 'No such Bot')
  if (a.isMain) throw new HttpError(400, 'The main Bot cannot be merged away')
  if (from === into) throw new HttpError(400, 'Pick a different Bot')
  if (b.archived) throw new HttpError(400, 'Bring that Bot back before merging into it')
  let nf = 0, nr = 0, nm = 0
  const taken = new Set(files(ctx).list(into).map((f) => (f.path ?? f.name).toLowerCase()))
  for (const f of files(ctx).list(from)) {
    // A same-path file keeps both: renamed in place first ("n (from Old).md", the extension stays last), then moved.
    const rel = f.path ?? f.name
    const name = taken.has(rel.toLowerCase()) ? f.name.replace(/(\.[^./]+)?$/, ` (from ${a.name})$1`) : f.name
    files(ctx).put(name === f.name ? { ...f, agentId: into } : { ...files(ctx).put({ ...f, name }), agentId: into })
    nf++
  }
  for (const r of ctx.scheduler.list(from)) { ctx.scheduler.put({ ...ctx.scheduler.get(r.id)!, agentId: into }); nr++ }
  const lines = ctx.db.prepare('SELECT text, created_at, source, by FROM mem_log WHERE agent_id=? AND dead=0 ORDER BY idx').all(from) as { text: string; created_at: number; source: string | null; by: string | null }[]
  for (const l of lines) {
    try { mem(ctx).append(into, `(from ${a.name}) ${l.text}`.slice(0, 270), l.source ?? undefined, l.created_at, l.by ?? undefined); nm++ /* the untrusted-source tag and author move with the line */ } catch { /* a line too long once prefixed: skipped */ }
  }
  for (const c of crews(ctx).list()) {
    if (!c.memberIds.includes(from)) continue
    crews(ctx).put({ ...c, memberIds: [...new Set(c.memberIds.map((m) => (m === from ? into : m)))] })
  }
  ctx.audit.log('bot_merged', from, { into, files: nf, routines: nr, memories: nm })
  setArchived(ctx, from, true)
  announce(ctx)
  return { files: nf, routines: nr, memories: nm }
}

export function benchRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/agents/:id/archive', async (c) => {
    const { archived } = z.object({ archived: z.boolean() }).parse(await c.req.json())
    return c.json(setArchived(ctx, c.req.param('id'), archived))
  })
  app.post('/api/agents/:id/merge', async (c) => {
    const no = denyNonApp(c); if (no) return no // moves files, routines and memories, then archives the source
    const { into } = z.object({ into: z.string().min(1).max(100) }).parse(await c.req.json())
    return c.json(mergeBot(ctx, c.req.param('id'), into))
  })
}
