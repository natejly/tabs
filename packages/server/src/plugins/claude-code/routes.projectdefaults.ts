import type { Hono } from 'hono'
import { z } from 'zod'
import { CODE_ENGINE_LABELS, CODE_ENGINES, overrideCount, projectEngineOn, type CodeProjectDefaults } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { store as mcpStore } from '../code-mcp/model.js'
import { ProjectDefaultsSchema, listSkills, rowsFor, tidy } from './projectdefaults.js'
import { defaultWorkspace, userMcpServers } from './runner.js'
import { config, repoOf, saveConfig } from './store.js'

const Env = z.object({ model: z.string().trim().max(100).optional(), fallbackModel: z.string().trim().max(200).optional(), workspace: z.enum(['new', 'current', '']).optional() }).strict()

/** Owner-only: per-project overrides and the all-projects values behind them (threads-projects-53/54, providers-09, automation-56). */
export function projectDefaultsRoutes(app: Hono, ctx: Ctx): void {
  const view = (repoId: string | undefined) => {
    const repo = repoId ? repoOf(ctx, repoId) : undefined
    if (repoId && !repo) throw new HttpError(404, 'No such project')
    const ws = defaultWorkspace(ctx, 'claude-code')
    return {
      repo: repo ? { id: repo.id, label: repo.label } : null,
      rows: rowsFor(ctx, repo, ws),
      own: { model: config(ctx).model ?? '', workspace: config(ctx).workspace ?? '' }, // what all projects set themselves, apart from what is derived
      automaticWorkspace: (config(ctx).interactive === true && config(ctx).auth === 'cli' ? 'new' : 'current') as 'new' | 'current', // runner.defaultWorkspace with nothing set
      overrides: repo?.defaults ?? {},
      engines: CODE_ENGINES.map((id) => ({ id, label: CODE_ENGINE_LABELS[id], on: projectEngineOn(repo?.defaults, id) })),
      mcp: [...new Set([...(repo && !repo.machineId ? Object.keys(userMcpServers(undefined, undefined, repo.path)) : []), ...(repo ? mcpStore(ctx).list().map((m) => m.name) : [])])].sort(), // names only: a server's command and env never leave
      skills: repo ? listSkills(repo) : [],
      projects: config(ctx).repos.map((r) => ({ id: r.id, label: r.label, overrides: overrideCount(r.defaults) })),
    }
  }
  app.get('/api/claude-code/project-defaults', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(view(c.req.query('repo') || undefined)) })
  // Replace a project's overrides (an empty object resets all of them): read-modify-write on the latest config so a stale settings form cannot undo it.
  app.put('/api/claude-code/repos/:id/defaults', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const repo = repoOf(ctx, c.req.param('id'))
    if (!repo) throw new HttpError(404, 'No such project')
    const p = ProjectDefaultsSchema.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const next: CodeProjectDefaults | undefined = tidy(p.data)
    const cfg = config(ctx)
    saveConfig(ctx, { ...cfg, repos: cfg.repos.map((r) => { if (r.id !== repo.id) return r; const { defaults: _d, ...rest } = r; return next ? { ...rest, defaults: next } : rest }) })
    return c.json(view(repo.id))
  })
  // The all-projects values that live in this plugin's config or the app's settings (auto-pull, wording and merge method have their own rows).
  app.put('/api/claude-code/project-defaults/env', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Env.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const { fallbackModel, ...own } = p.data
    if (fallbackModel !== undefined) ctx.settings.put({ codeFallbackModel: fallbackModel }, 'owner')
    if (Object.keys(own).length) {
      const { model: _m, workspace: _w, ...cur } = config(ctx)
      saveConfig(ctx, { ...cur, ...(own.model !== undefined ? (own.model ? { model: own.model } : {}) : config(ctx).model ? { model: config(ctx).model } : {}), ...(own.workspace !== undefined ? (own.workspace ? { workspace: own.workspace } : {}) : config(ctx).workspace ? { workspace: config(ctx).workspace } : {}) })
    }
    return c.json(view(undefined))
  })
}
