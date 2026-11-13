import type { Hono } from 'hono'
import { z } from 'zod'
import type { BotFile, Entry } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { reviewedRoutes, reviewedVersion } from './reviewmark.js'
import { files, versions } from './tools.js'

export type OutputState = 'new' | 'reviewed' | 'reverted'
export interface FileOutput {
  id: string
  name: string
  path: string
  kind: BotFile['kind']
  /** The newest version the Bot wrote in this thread, and the first. */
  botVersion: number
  firstVersion: number
  /** The Bot made the file in this thread. */
  created: boolean
  /** The file now (an owner edit or a revert can sit above botVersion). */
  version: number
  state: OutputState
  /** The version just before the Bot's first one in this thread; revert puts it back. Absent for a file the Bot created. */
  baseVersion?: number
  updatedAt: number
}

const MAX_OUTPUTS = 50

/**
 * The files a thread's Bot created or edited: its `artifact` cards of type file (file_create, file_edit, PDF export write one per save).
 * Files the Bot's shell wrote straight into the folder carry no thread, so they are not here.
 */
export function threadOutputs(ctx: Ctx, agentId: string, sessionId: string): FileOutput[] {
  const rows = ctx.db.prepare("SELECT data FROM entries WHERE agent_id=? AND session_id=? AND kind='artifact' ORDER BY seq").all(agentId, sessionId) as { data: string }[]
  const span = new Map<string, { first: number; last: number }>()
  for (const r of rows) {
    const b = (JSON.parse(r.data) as Entry).body
    if (b.kind !== 'artifact' || b.type !== 'file' || !b.version) continue
    const s = span.get(b.id)
    span.set(b.id, s ? { first: Math.min(s.first, b.version), last: Math.max(s.last, b.version) } : { first: b.version, last: b.version })
  }
  const out: FileOutput[] = []
  for (const [id, s] of span) {
    const f = files(ctx).get(id)
    if (!f) continue // deleted since
    const base = s.first > 1 ? s.first - 1 : undefined
    const top = versions(ctx).get(`${id}:${f.version}`)
    // Reverted: the owner restored the version from before the Bot's first edit, after the Bot's last one.
    const reverted = base !== undefined && f.version > s.last && top?.label === 'restore' && top.text === versions(ctx).get(`${id}:${base}`)?.text
    out.push({
      id, name: f.name, path: f.path ?? f.name, kind: f.kind, botVersion: s.last, firstVersion: s.first, created: s.first === 1, version: f.version,
      state: reverted ? 'reverted' : reviewedVersion(ctx, id) >= s.last ? 'reviewed' : 'new',
      ...(base !== undefined ? { baseVersion: base } : {}), updatedAt: f.updatedAt,
    })
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_OUTPUTS)
}

export function outputRoutes(app: Hono, ctx: Ctx): void {
  reviewedRoutes(app, ctx)
  // Static path: mounted before `/api/files/:id`.
  app.get('/api/files/outputs', (c) => {
    const { agentId, sessionId } = z.object({ agentId: z.string().min(1), sessionId: z.string().min(1) }).parse({ agentId: c.req.query('agentId'), sessionId: c.req.query('sessionId') })
    if (!ctx.agents.get(agentId)) throw new HttpError(404, 'No such Bot')
    return c.json(threadOutputs(ctx, agentId, sessionId))
  })
}
