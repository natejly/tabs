import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { ownerOnly } from '../../auth.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { dbStorage, reclaim } from './storage.js'
import { clearTheme, checkVars, readTheme, writeTheme } from './theme.js'
import { summarize, traceLines } from './trace.js'
import { dailyByModel, validDay } from './usage.js'

const startedAt = Date.now()

/** What the `tabs` command line asks of a running server beyond the routes the app already has: host facts, database space, a trace summary, daily usage, the environment theme and local feedback notes. Owner only. */
const tabscli: PluginManifest = {
  id: 'tabscli',
  halt: () => 0, // no agent work
  name: 'Command line',
  icon: 'terminal',
  version: '1.0.0',
  description: 'Server side of the `tabs` command (doctor, trace, usage, theme, feedback)',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  routes: (app, ctx) => {
    app.use('/api/tabscli/*', ownerOnly)
    app.get('/api/tabscli/info', (c) => c.json({ pid: process.pid, node: process.version, platform: process.platform, dataRoot: ctx.cfg.dataRoot, port: ctx.cfg.port, startedAt, uptimeMs: Date.now() - startedAt }))
    app.get('/api/tabscli/db', (c) => c.json(dbStorage(ctx.db, ctx.cfg.dataRoot)))
    app.post('/api/tabscli/db/reclaim', async (c) => {
      const b = z.object({ dryRun: z.boolean().optional() }).parse(await c.req.json().catch(() => ({})))
      try { return c.json(reclaim(ctx.db, ctx.cfg.dataRoot, b)) } catch (e) { throw new HttpError(507, (e as Error).message) }
    })
    app.get('/api/tabscli/trace', (c) => {
      const since = Number(c.req.query('since')) || undefined, limit = Number(c.req.query('limit')) || undefined
      return c.json(summarize(traceLines(ctx.cfg.dataRoot), { since, limit }))
    })
    app.get('/api/tabscli/usage', (c) => {
      const today = new Date().toISOString().slice(0, 10)
      const until = c.req.query('until') ?? today, since = c.req.query('since') ?? new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)
      if (!validDay(since) || !validDay(until)) throw new HttpError(400, 'since and until are days like 2026-12-19')
      return c.json({ since, until, ...dailyByModel(ctx.db, since, until) })
    })
    app.get('/api/tabscli/theme', (c) => c.json({ theme: readTheme(ctx.cfg.dataRoot) }))
    app.put('/api/tabscli/theme', async (c) => {
      const b = z.object({ name: z.string().max(60).optional(), vars: z.record(z.string(), z.unknown()) }).parse(await c.req.json().catch(() => null))
      const v = checkVars(b.vars)
      if (!v.ok) throw new HttpError(400, v.error)
      return c.json({ theme: writeTheme(ctx.cfg.dataRoot, b.name ?? 'Custom', v.vars) })
    })
    app.delete('/api/tabscli/theme', (c) => c.json({ cleared: clearTheme(ctx.cfg.dataRoot) }))
    // Notes for yourself or a triage agent: kept in the data folder, never sent anywhere.
    const notes = path.join(ctx.cfg.dataRoot, 'feedback.jsonl')
    app.get('/api/tabscli/feedback', (c) => {
      const rows: unknown[] = []
      try { for (const l of fs.readFileSync(notes, 'utf8').split('\n')) if (l) { try { rows.push(JSON.parse(l)) } catch { /* torn */ } } } catch { /* none yet */ }
      return c.json({ notes: rows.slice(-100).reverse() })
    })
    app.post('/api/tabscli/feedback', async (c) => {
      const b = z.object({ text: z.string().trim().min(1).max(4000), kind: z.enum(['bug', 'idea', 'note']).optional() }).parse(await c.req.json().catch(() => null))
      const row = { at: Date.now(), kind: b.kind ?? 'note', text: b.text }
      fs.appendFileSync(notes, `${JSON.stringify(row)}\n`, { mode: 0o600 })
      return c.json(row)
    })
  },
}
export default tabscli
