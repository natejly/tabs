import fs from 'node:fs'
import path from 'node:path'
import { CODE_EFFORTS, type CodeControl, type CodeEvent, type CodeSummary } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { candidates } from './candidates.js'
import { git, worktrees } from './git.js'
import { mem } from './memory.js'
import { addRepo, isRepo } from './repos.js'
import { capsFor, control, create, fork, interrupt, livePartial, probe, rename, resume, steer, stop } from './runner.js'
import { config, events, merges, pub, repoOf, SCALAR, saveConfig, sessions } from './store.js'
import { codeEventText, termRead, termReady, termSeed } from './term.js'

const Repo = z.object({
  id: z.string().min(1).max(64), label: z.string().min(1).max(80), path: z.string().refine(isRepo, 'Not a git work tree'),
  base: z.string().min(1).max(200), mergeInto: z.string().refine(isRepo, 'Merge target is not a git work tree').optional(), qa: z.string().max(1000).optional(),
})
const Config = z.object({
  repos: z.array(Repo).max(50).refine((r) => new Set(r.map((x) => x.id)).size === r.length, 'Duplicate repo id'),
  ...SCALAR,
  interactive: z.boolean().optional(),
  effort: z.enum(CODE_EFFORTS).optional(),
  permissions: z.object({ mode: z.enum(['ask', 'auto', 'allowed', 'plan']), allowedTools: z.array(z.string().trim().min(1).max(200)).max(50), skipPermissions: z.boolean(), /* E16: accepted for old clients, ignored */ agentDecides: z.boolean().optional() }).optional(),
})

/** The repo's shared .git dir as an absolute realpath: equal for a checkout and its worktrees. */
const commonDir = async (cwd: string): Promise<string> => fs.realpathSync(path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim()))

const Steer = z.object({
  text: z.string().max(4000).optional(), priority: z.enum(['now', 'next']).optional(), expectedTurnId: z.string().max(64).optional(),
  cols: z.number().int().min(2).max(500).optional(), rows: z.number().int().min(2).max(200).optional(),
  /** Base64 attachments: images and PDFs become SDK content blocks; other files (and all files on the live terminal) are saved in the worktree and named by path. */
  files: z.array(z.object({ name: z.string().min(1).max(200), mime: z.string().max(100), data: z.string().max(7_000_000) })).max(5).optional(),
}).refine((b) => !!b.text?.trim() || !!b.files?.length || (b.cols !== undefined && b.rows !== undefined), { message: 'Nothing to send' })
const Create = z.object({
  repoId: z.string().min(1).max(64), prompt: z.string().trim().min(1).max(50_000), agentId: z.string().max(100).optional(), worktree: z.string().max(1000).optional(), branch: z.string().max(200).optional(),
  title: z.string().max(200).optional(), model: z.string().max(100).optional(), effort: z.enum(CODE_EFFORTS).optional(), permissionMode: z.enum(['default', 'acceptEdits', 'plan', 'dontAsk']).optional(), confirm: z.boolean().optional(),
})
const S1 = z.string().min(1).max(200)
const Control = z.discriminatedUnion('op', [
  z.object({ op: z.literal('model'), value: z.string().max(100).optional() }), z.object({ op: z.literal('effort'), value: z.enum(CODE_EFFORTS) }),
  z.object({ op: z.literal('thinking'), value: z.number().int().min(0).max(200_000).nullable() }), z.object({ op: z.literal('permissionMode'), value: z.string().max(40) }),
  z.object({ op: z.literal('stopTask'), value: S1 }), z.object({ op: z.literal('background'), value: S1.optional() }),
  z.object({ op: z.literal('mcpToggle'), name: S1, enabled: z.boolean() }), z.object({ op: z.literal('mcpReconnect'), name: S1 }),
  z.object({ op: z.literal('settings'), value: z.record(z.unknown()) }), z.object({ op: z.literal('outputStyle'), value: z.string().max(60) }),
  z.object({ op: z.literal('rewind'), messageId: S1, dryRun: z.boolean().optional() }),
  z.object({ op: z.literal('compact') }), z.object({ op: z.literal('clear') }), z.object({ op: z.literal('reloadPlugins') }), z.object({ op: z.literal('refreshCaps') }),
])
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
    const no = denyNonOwner(c); if (no) return no
    const p = Config.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    for (const r of p.data.repos) {
      if (r.mergeInto && (await commonDir(r.path).catch(() => 'a')) !== (await commonDir(r.mergeInto).catch(() => 'b'))) throw new HttpError(400, `repos.${r.id}.mergeInto: the merge target must be a checkout of the same repo`)
    }
    saveConfig(ctx, { ...p.data, permissions: { ...config(ctx).permissions, ...p.data.permissions } })
    return c.json(config(ctx))
  })

  app.get('/api/claude-code/repos/candidates', async (c) => c.json(await candidates(config(ctx).repos.map((r) => r.path))))
  app.post('/api/claude-code/repos', async (c) => {
    const b = await body(c, z.object({ path: z.string().min(1).max(1000), label: z.string().min(1).max(80).optional() }))
    const { cfg, repo } = await addRepo(ctx, b.path, b.label)
    return c.json({ ...cfg, repoId: repo.id })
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
  app.get('/api/claude-code/sessions/:id', (c) => { const s = pub(get(c.req.param('id'))); const partial = livePartial(ctx, s.id); return c.json(partial ? { ...s, partial } : s) })
  /** Owner-started session: the same create() the Bot tool uses, origin 'user' (it stays live between turns). */
  app.post('/api/claude-code/sessions', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Create)
    const agentId = b.agentId || config(ctx).defaultAgentId || ctx.agents.list()[0]?.id
    if (!agentId) throw new HttpError(400, 'Create a Bot first: every session belongs to one')
    const r = await create(ctx, { ...b, agentId, source: 'user', origin: 'user', permissionMode: b.permissionMode })
    return c.json('needsConfirmation' in r ? r : pub(r))
  })
  app.patch('/api/claude-code/sessions/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ title: z.string().min(1).max(200) }))
    get(c.req.param('id'))
    return c.json(pub(rename(ctx, c.req.param('id'), b.title)))
  })
  app.post('/api/claude-code/sessions/:id/control', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Control)
    get(c.req.param('id'))
    return c.json({ ok: true, result: (await control(ctx, c.req.param('id'), b as CodeControl)) ?? null })
  })
  app.post('/api/claude-code/sessions/:id/fork', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ at: z.string().max(100).optional(), prompt: z.string().max(50_000).optional() }), true)
    get(c.req.param('id'))
    const r = await fork(ctx, c.req.param('id'), { ...b, source: 'user' })
    return c.json('needsConfirmation' in r ? r : pub(r))
  })
  app.get('/api/claude-code/sessions/:id/caps', async (c) => (get(c.req.param('id')), c.json(await capsFor(ctx, c.req.param('id')).catch((e) => { throw new HttpError(503, errMsg(e)) }))))
  /** Models, slash commands, agents and MCP servers as Claude Code reports them for a repo (before any session exists). */
  app.get('/api/claude-code/caps', async (c) => {
    const r = repoOf(ctx, c.req.query('repoId') ?? '') ?? config(ctx).repos[0]
    if (!r) throw new HttpError(404, 'Add a repo first')
    return c.json(await probe(ctx, r.path).catch((e) => { throw new HttpError(503, errMsg(e)) }))
  })
  app.post('/api/claude-code/sessions/:id/steer', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Steer)
    get(c.req.param('id'))
    await steer(ctx, c.req.param('id'), b.text ?? '', b.priority, b.cols !== undefined && b.rows !== undefined ? { cols: b.cols, rows: b.rows } : undefined, b.expectedTurnId, b.files)
    return c.json({ ok: true })
  })
  app.post('/api/claude-code/sessions/:id/interrupt', async (c) => {
    const b = await body(c, z.object({ expectedTurnId: z.string().max(64).optional() }), true)
    get(c.req.param('id'))
    await interrupt(ctx, c.req.param('id'), b.expectedTurnId)
    return c.json({ ok: true })
  })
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
  app.get('/api/claude-code/sessions/:id/term', (c) => {
    const s = get(c.req.param('id'))
    if (!termReady(ctx, s.id)) {
      const all: CodeEvent[] = []
      let after = 0
      for (;;) {
        const batch = events(ctx, s.id, after, 1000)
        all.push(...batch)
        if (batch.length < 1000) break
        after = batch[batch.length - 1]!.seq
      }
      termSeed(ctx, s.id, all.map(codeEventText).join(''))
    }
    const q = Number(c.req.query('after'))
    return c.json(termRead(ctx, s.id, Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
  })
  app.get('/api/claude-code/sessions/:id/events', (c) => {
    const s = get(c.req.param('id'))
    const n = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d)
    return c.json(events(ctx, s.id, Math.max(n(c.req.query('after'), 0), 0), Math.min(Math.max(n(c.req.query('limit'), 200), 1), 1000)))
  })
}
