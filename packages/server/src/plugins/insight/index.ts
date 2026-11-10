import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { denyNonOwner } from '../../auth.js'
import { log } from '../../log.js'
import { HttpError, uid } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { marksOf, recordTurn, runsOf, turnsOf } from './record.js'
import { finishedRun } from './rows.js'
import { buildCase, caseFile, removeCase, resolveTurn, writeCase } from './turn.js'
import fs from 'node:fs'

interface Job { id: string; name: string; botId: string; prompt: string; /** Set when the saved turn carried files, which a job cannot send again. */ note?: string; createdAt: number; lastRunAt?: number }

const name = z.string().trim().min(1).max(60)
const target = z.object({ agentId: z.string().min(1), at: z.number().optional() })
const jobsOf = (ctx: Ctx) => ctx.store<Job>('insight_jobs')
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const insight: PluginManifest = {
  id: 'insight',
  name: 'Insight',
  icon: 'chart',
  version: '1.0.0',
  description: 'Marks wrong replies and keeps saved jobs',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  capabilities: ['db:own', 'fs:dataRoot', 'loop:runTurn'],
  client: { desktop: 'insight', ios: 'generic' },
  collections: ['insight_marks', 'insight_jobs', 'insight_runs', 'insight_turns'],
  turnDone: recordTurn,
  onAgentDelete(ctx, agentId) {
    for (const m of marksOf(ctx).list().filter((x) => x.botId === agentId)) (removeCase(ctx, m.id), marksOf(ctx).del(m.id))
    for (const j of jobsOf(ctx).list().filter((x) => x.botId === agentId)) {
      for (const r of runsOf(ctx).list().filter((x) => x.jobId === j.id)) runsOf(ctx).del(r.id)
      jobsOf(ctx).del(j.id)
    }
  },
  routes(app, ctx) {
    const marks = marksOf(ctx), jobs = jobsOf(ctx), runs = runsOf(ctx)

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
        const r = runs.get(existing.turnId); if (r) runs.put({ ...r, marked: false })
        return c.json({ marked: false })
      }
      const t = resolveTurn(ctx, q.agentId, { at: q.at, finished: true })
      const id = uid()
      const mark = { id, botId: q.agentId, sessionId: t.user.sessionId, turnId: t.user.entryId, fromSeq: t.entries[0]!.seq, toSeq: t.entries.at(-1)!.seq, kind: 'wrong' as const, outcome: turnsOf(ctx).get(t.user.entryId)?.outcome ?? ('none' as const), createdAt: Date.now() }
      const kase = buildCase(ctx, t, mark)
      writeCase(ctx, kase)
      marks.put({ ...mark, replayable: kase.replayable })
      const r = runs.get(mark.turnId); if (r) runs.put({ ...r, marked: true })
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

    // ---- saved jobs ----
    const view = (j: Job) => {
      const last = runs.list().filter((r) => r.jobId === j.id && r.endedAt !== undefined).sort((a, b) => b.startedAt - a.startedAt).slice(0, 10)
      return { ...j, botName: ctx.agents.get(j.botId)?.name ?? 'Bot (deleted)', recent: { finished: last.filter(finishedRun).length, total: last.length } }
    }
    app.get('/api/insight/jobs', (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(jobs.list().map(view))
    })
    app.post('/api/insight/jobs', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const q = target.extend({ name }).parse(await c.req.json().catch(() => ({})))
      if (jobs.list().some((j) => sameName(j.name, q.name))) throw new HttpError(409, 'A job with that name already exists')
      const t = resolveTurn(ctx, q.agentId, { at: q.at })
      const prompt = t.user.body.text.trim()
      if (!prompt) throw new HttpError(400, 'That message has no text to save')
      const hadFiles = !!(t.user.body.attachments?.length || t.user.body.images?.length)
      const job: Job = { id: uid(), name: q.name, botId: q.agentId, prompt, ...(hadFiles ? { note: 'had attachments' } : {}), createdAt: Date.now() }
      jobs.put(job)
      return c.json(view(job))
    })
    app.patch('/api/insight/jobs/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const j = jobs.get(c.req.param('id'))
      if (!j) throw new HttpError(404, 'No such job')
      const q = z.object({ name }).parse(await c.req.json().catch(() => ({})))
      if (jobs.list().some((x) => x.id !== j.id && sameName(x.name, q.name))) throw new HttpError(409, 'A job with that name already exists')
      return c.json(view(jobs.put({ ...j, name: q.name })))
    })
    app.delete('/api/insight/jobs/:id', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const j = jobs.get(c.req.param('id'))
      if (!j) throw new HttpError(404, 'No such job')
      for (const r of runs.list().filter((x) => x.jobId === j.id)) runs.del(r.id)
      jobs.del(j.id)
      return c.json({ ok: true })
    })
    // The same send the composer makes (approvals, taint and floors apply as for any owner message), queued behind work in progress instead of steering it.
    app.post('/api/insight/jobs/:id/run', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const j = jobs.get(c.req.param('id'))
      if (!j) throw new HttpError(404, 'No such job')
      if (ctx.agents.get(j.botId)?.kind !== 'bot') throw new HttpError(404, 'The Bot for this job no longer exists')
      if (ctx.settings.get().halted) throw new HttpError(409, 'Boathouse is stopped. Resume in Settings.')
      const messageId = uid(), now = Date.now()
      runs.put({ id: messageId, jobId: j.id, turnId: messageId, botId: j.botId, startedAt: now }) // the turnDone hook finds it by message id
      try { await ctx.loop.sendPrompt({ agentId: j.botId, messageId, text: j.prompt, initiator: 'user', queue: true }) } catch (e) { runs.del(messageId); throw e }
      jobs.put({ ...j, lastRunAt: now })
      return c.json({ runId: messageId, agentId: j.botId })
    })

  },
}
export default insight
