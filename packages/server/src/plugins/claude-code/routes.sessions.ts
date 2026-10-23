import fs from 'node:fs'
import path from 'node:path'
import type { CodeSummary } from '@grokbot/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { candidates } from './candidates.js'
import { git, worktrees } from './git.js'
import { mem } from './memory.js'
import { create, interrupt, resume, steer, stop } from './runner.js'
import { config, events, merges, pub, repoOf, saveConfig, sessions } from './store.js'

export const isRepo = (p: string): boolean => path.isAbsolute(p) && fs.existsSync(path.join(p, '.git'))
const Repo = z.object({
  id: z.string().min(1).max(64), label: z.string().min(1).max(80), path: z.string().refine(isRepo, 'Not a git work tree'),
  base: z.string().min(1).max(200), mergeInto: z.string().refine(isRepo, 'Merge target is not a git work tree').optional(), qa: z.string().max(1000).optional(),
})
const Config = z.object({
  repos: z.array(Repo).max(50).refine((r) => new Set(r.map((x) => x.id)).size === r.length, 'Duplicate repo id'),
  maxBudgetUsd: z.number().positive().max(1000),
  idleCloseMin: z.number().int().min(1).max(1440), auth: z.enum(['apiKey', 'cli']), model: z.string().max(100).optional(), defaultAgentId: z.string().max(100).optional(),
})

/** The repo's shared .git dir as an absolute realpath: equal for a checkout and its worktrees. */
const commonDir = async (cwd: string): Promise<string> => fs.realpathSync(path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim()))

const Create = z.object({
  repoId: z.string().min(1).max(64), worktree: z.string().max(1000).optional(), branch: z.string().max(64).optional(), prompt: z.string().max(50_000).default(''),
  title: z.string().max(200).optional(), agentId: z.string().max(100).optional(), model: z.string().max(100).optional(), resume: z.string().uuid().optional(), confirm: z.boolean().optional(),
})
const Steer = z.object({ text: z.string().min(1).max(4000), priority: z.enum(['now', 'next']).optional() })
const Resume = z.object({ prompt: z.string().max(50_000).optional(), confirm: z.boolean().optional() })
async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>, optional = false): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => (optional ? {} : null)))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

export function sessionRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/summary', (c) => {
    const all = sessions(ctx).list()
    const jobs = merges(ctx).list()
    const out: CodeSummary = {
      active: all.filter((s) => s.live).length, queued: all.filter((s) => s.state === 'queued').length, waiting: all.filter((s) => s.state === 'waiting').length,
      memoryPct: Math.round(mem.level()), mergeRunning: jobs.some((j) => j.state === 'running'), mergeReady: jobs.filter((j) => j.state === 'merged').length,
    }
    return c.json(out)
  })
  app.get('/api/claude-code/config', (c) => c.json(config(ctx)))
  app.put('/api/claude-code/config', async (c) => {
    const p = Config.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    for (const r of p.data.repos) {
      if (r.mergeInto && (await commonDir(r.path).catch(() => 'a')) !== (await commonDir(r.mergeInto).catch(() => 'b'))) throw new HttpError(400, `repos.${r.id}.mergeInto: the merge target must be a checkout of the same repo`)
    }
    saveConfig(ctx, p.data)
    return c.json(config(ctx))
  })

  app.get('/api/claude-code/repos/candidates', async (c) => c.json(await candidates(config(ctx).repos.map((r) => r.path))))
  app.post('/api/claude-code/repos', async (c) => {
    const b = await body(c, z.object({ path: z.string().min(1).max(1000), label: z.string().min(1).max(80).optional() }))
    if (!isRepo(b.path)) throw new HttpError(400, 'Pick the folder of a git repo (an absolute path with a .git inside).')
    const top = fs.realpathSync((await git(b.path, ['rev-parse', '--show-toplevel']).catch((e) => { throw new HttpError(400, `Not a git work tree: ${errMsg(e)}`.slice(0, 300)) })).trim())
    const cfg = config(ctx)
    if (cfg.repos.some((r) => fs.existsSync(r.path) && fs.realpathSync(r.path) === top)) return c.json(cfg)
    const name = path.basename(top)
    const slug = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'repo'
    let id = slug
    for (let n = 2; cfg.repos.some((r) => r.id === id); n++) id = `${slug}-${n}`
    const origin = (await git(top, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim()
    const cur = (await git(top, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim()
    const base = origin || (cur && cur !== 'HEAD' ? cur : 'origin/main')
    saveConfig(ctx, { ...cfg, repos: [...cfg.repos, { id, label: b.label ?? name, path: top, base }] })
    return c.json(config(ctx))
  })

  app.get('/api/claude-code/repos/:id/worktrees', async (c) => {
    const r = repoOf(ctx, c.req.param('id'))
    if (!r) throw new HttpError(404, 'No such repo')
    return c.json(await worktrees(r.path).catch((e) => { throw new HttpError(400, errMsg(e)) }))
  })

  const get = (id: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    return s
  }
  // `?all=1` is accepted for the panel; there is no per-Bot filter to lift, so the list is always everything.
  app.get('/api/claude-code/sessions', (c) => c.json(sessions(ctx).list().sort((a, b) => b.createdAt - a.createdAt).map(pub)))
  app.post('/api/claude-code/sessions', async (c) => {
    const b = await body(c, Create)
    const agentId = b.agentId ?? config(ctx).defaultAgentId ?? ctx.agents.ensureMain().id
    const s = await create(ctx, { ...b, prompt: b.prompt ?? '', agentId, source: 'user' })
    return 'needsConfirmation' in s ? c.json(s) : c.json(pub(s), 201)
  })
  app.get('/api/claude-code/sessions/:id', (c) => c.json(pub(get(c.req.param('id')))))
  app.post('/api/claude-code/sessions/:id/steer', async (c) => {
    const b = await body(c, Steer)
    get(c.req.param('id'))
    await steer(ctx, c.req.param('id'), b.text, b.priority)
    return c.json({ ok: true })
  })
  app.post('/api/claude-code/sessions/:id/interrupt', async (c) => (get(c.req.param('id')), await interrupt(ctx, c.req.param('id')), c.json({ ok: true })))
  app.post('/api/claude-code/sessions/:id/stop', async (c) => (get(c.req.param('id')), await stop(ctx, c.req.param('id')), c.json({ ok: true })))
  app.post('/api/claude-code/sessions/:id/resume', async (c) => {
    const b = await body(c, Resume, true)
    get(c.req.param('id'))
    const r = await resume(ctx, c.req.param('id'), b.prompt, b.confirm)
    return r ? c.json(r) : c.json(pub(get(c.req.param('id'))))
  })
  app.delete('/api/claude-code/sessions/:id', (c) => {
    const s = get(c.req.param('id'))
    if (s.live) throw new HttpError(409, 'Stop the session first')
    sessions(ctx).del(s.id)
    ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(s.id)
    return c.json({ ok: true })
  })
  app.get('/api/claude-code/sessions/:id/events', (c) => {
    const s = get(c.req.param('id'))
    const n = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d)
    return c.json(events(ctx, s.id, Math.max(n(c.req.query('after'), 0), 0), Math.min(Math.max(n(c.req.query('limit'), 200), 1), 1000)))
  })
}
