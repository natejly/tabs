import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { denyNonOwner } from '../../auth.js'
import { log } from '../../log.js'
import { HttpError, uid } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { marksOf, recordTurn, turnsOf } from './record.js'
import { buildCase, caseFile, removeCase, resolveTurn, writeCase } from './turn.js'
import fs from 'node:fs'

const target = z.object({ agentId: z.string().min(1), at: z.number().optional() })

const insight: PluginManifest = {
  id: 'insight',
  name: 'Insight',
  icon: 'chart',
  version: '1.0.0',
  description: 'Marks wrong replies and keeps a compact record of working turns',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  capabilities: ['db:own', 'fs:dataRoot'],
  client: { desktop: 'insight', ios: 'generic' },
  collections: ['insight_marks', 'insight_turns'],
  turnDone: recordTurn,
  onAgentDelete(ctx, agentId) {
    for (const m of marksOf(ctx).list().filter((x) => x.botId === agentId)) (removeCase(ctx, m.id), marksOf(ctx).del(m.id))
  },
  routes(app, ctx) {
    const marks = marksOf(ctx)

    // ---- "This was wrong" ----
    app.get('/api/insight/marks/for', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = target.parse({ agentId: c.req.query('agentId'), at: c.req.query('at') ? Number(c.req.query('at')) : undefined })
      const t = resolveTurn(ctx, q.agentId, { at: q.at })
      const m = marks.list().find((x) => x.botId === q.agentId && x.turnId === t.user.entryId)
      return c.json({ turnId: t.user.entryId, ...(m ? { mark: { id: m.id, note: m.note ?? '' } } : {}) })
    })
    app.post('/api/insight/marks', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = target.parse(await c.req.json().catch(() => ({})))
      const existing = marks.list().find((x) => x.botId === q.agentId && x.turnId === resolveTurn(ctx, q.agentId, { at: q.at }).user.entryId)
      if (existing) { // a second click undoes it, and the saved case goes with it
        marks.del(existing.id); removeCase(ctx, existing.id)
        return c.json({ marked: false })
      }
      const t = resolveTurn(ctx, q.agentId, { at: q.at, finished: true })
      const id = uid()
      const mark = { id, botId: q.agentId, sessionId: t.user.sessionId, turnId: t.user.entryId, fromSeq: t.entries[0]!.seq, toSeq: t.entries.at(-1)!.seq, kind: 'wrong' as const, outcome: turnsOf(ctx).get(t.user.entryId)?.outcome ?? ('none' as const), createdAt: Date.now() }
      const kase = buildCase(ctx, t, mark)
      writeCase(ctx, kase)
      marks.put({ ...mark, replayable: kase.replayable })
      return c.json({ marked: true, mark: { id, note: '' } })
    })
    app.put('/api/insight/marks/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const m = marks.get(c.req.param('id'))
      if (!m) throw new HttpError(404, 'No such mark')
      const { note } = z.object({ note: z.string().trim().max(300) }).parse(await c.req.json().catch(() => ({})))
      marks.put({ ...m, ...(note ? { note } : { note: undefined }) })
      try {
        const f = caseFile(ctx, m.id), k = JSON.parse(fs.readFileSync(f, 'utf8')) as { marked: Record<string, unknown> }
        k.marked = { ...k.marked, note: note || undefined }
        fs.writeFileSync(f, JSON.stringify(k, null, 2) + '\n', { mode: 0o600 })
      } catch (e) { log.warn('insight', `[insight] could not update the saved case: ${e instanceof Error ? e.message : e}`) }
      return c.json({ ok: true })
    })

  },
}
export default insight
