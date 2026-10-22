import fs from 'node:fs'
import path from 'node:path'
import type { CodeSummary } from '@grokbot/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { memoryLevel } from './memory.js'
import { config, merges, saveConfig, sessions } from './store.js'

const isRepo = (p: string): boolean => path.isAbsolute(p) && fs.existsSync(path.join(p, '.git'))
const Repo = z.object({
  id: z.string().min(1).max(64), label: z.string().min(1).max(80), path: z.string().refine(isRepo, 'Not a git work tree'),
  base: z.string().min(1).max(200), mergeInto: z.string().refine(isRepo, 'Merge target is not a git work tree').optional(), qa: z.string().max(1000).optional(),
})
const Config = z.object({
  repos: z.array(Repo).max(50).refine((r) => new Set(r.map((x) => x.id)).size === r.length, 'Duplicate repo id'),
  maxConcurrent: z.number().int().min(1).max(20), minMemoryPct: z.number().min(0).max(100), maxBudgetUsd: z.number().positive().max(1000),
  idleCloseMin: z.number().int().min(1).max(1440), auth: z.enum(['apiKey', 'cli']), model: z.string().max(100).optional(), defaultAgentId: z.string().max(100).optional(),
})

export function sessionRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/summary', (c) => {
    const all = sessions(ctx).list()
    const jobs = merges(ctx).list()
    const out: CodeSummary = {
      active: all.filter((s) => s.live).length, queued: all.filter((s) => s.state === 'queued').length, waiting: all.filter((s) => s.state === 'waiting').length,
      memoryPct: Math.round(memoryLevel()), mergeRunning: jobs.some((j) => j.state === 'running'), mergeReady: jobs.filter((j) => j.state === 'merged').length,
    }
    return c.json(out)
  })
  app.get('/api/claude-code/config', (c) => c.json(config(ctx)))
  app.put('/api/claude-code/config', async (c) => {
    const p = Config.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    saveConfig(ctx, p.data)
    return c.json(config(ctx))
  })
}
