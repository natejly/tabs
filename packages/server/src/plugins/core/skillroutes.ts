import { SETTINGS_PATHS } from '@boathouse/protocol'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { rawCtx } from '../../rawctx.js'

const home = (p: string): string => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p)
const installBody = z.object({ path: z.string().min(1).max(4096).transform(home), replace: z.boolean().optional() })
const importBody = z.object({ names: z.array(z.string().max(64)).max(200).optional(), replace: z.boolean().optional() })

/** Skills management and suggestion cards: the core plugin owns the skill and suggest tools, so it owns their HTTP surface too. */
export function skillRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/skills', (c) => (ctx.skills.list().forEach((s) => ctx.skills.verified(s.name)), c.json(ctx.skills.list()))) // re-checks pins so a changed folder shows as such
  app.post('/api/skills/install', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = installBody.parse(await c.req.json())
    if (!path.isAbsolute(b.path)) throw new HttpError(400, 'Install failed because the path must be absolute.')
    const s = ctx.skills.installFromPath(b.path, 'folder', b.replace)
    ctx.audit.log('skill_installed', undefined, { name: s.name, source: 'folder', hash: s.hash })
    return c.json(s, 201)
  })
  const importClaude = async (names: string[] | undefined, replace?: boolean) => {
    if (!names) return { candidates: ctx.skills.claudeCandidates() }
    const r = ctx.skills.importClaude(names, replace)
    for (const s of r.installed) ctx.audit.log('skill_installed', undefined, { name: s.name, source: 'claude', hash: s.hash })
    return r
  }
  app.get('/api/skills/import-claude', async (c) => c.json(await importClaude(undefined)))
  app.post('/api/skills/import-claude', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = importBody.parse(await c.req.json().catch(() => ({})))
    return c.json(await importClaude(b.names, b.replace))
  })
  app.get('/api/skills/:name', (c) => (ctx.skills.verified(c.req.param('name')), c.json(ctx.skills.detail(c.req.param('name')))))
  app.post('/api/skills/:name/accept-changes', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = ctx.skills.acceptChanges(c.req.param('name'))
    ctx.audit.log('skill_repinned', undefined, { name: s.name, hash: s.hash })
    return c.json(s)
  })
  app.delete('/api/skills/:name', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const name = c.req.param('name')
    const src = ctx.skills.get(name)?.source
    if (src?.includes(':')) throw new HttpError(400, `This skill belongs to ${src}. Remove that package in ${SETTINGS_PATHS.builtIn} instead.`)
    ctx.skills.remove(name)
    for (const a of ctx.agents.list()) if (a.skills?.includes(name)) rawCtx(ctx).agents.update(a.id, { skills: a.skills.filter((n) => n !== name) })
    return c.json({ ok: true })
  })

  app.get('/api/suggestions', (c) => {
    const status = c.req.query('status')
    return c.json(ctx.suggestions.list(c.req.query('agentId') || undefined, status === 'open' || status === 'accepted' || status === 'dismissed' ? status : undefined))
  })
  // A phone may accept only what leaves plugins, skills, tools and autonomy alone: a routine, or a crew of existing Bots. Integration, Bot (carries plugins) and skill cards are the Mac's.
  app.post('/api/suggestions/:id/accept', async (c) => {
    const p = ctx.suggestions.get(c.req.param('id'))?.payload
    const safe = p && (p.kind === 'routine' || ((p.kind === 'group_chat' || p.kind === 'crew') && !p.memberIds.some((m) => m.startsWith('new:'))))
    if (p && !safe) { const no = denyNonOwner(c, 'Accept this on your Mac'); if (no) return no }
    return c.json(await ctx.suggestions.accept(c.req.param('id')))
  })
  app.post('/api/suggestions/:id/dismiss', (c) => c.json(ctx.suggestions.dismiss(c.req.param('id'))))
}
