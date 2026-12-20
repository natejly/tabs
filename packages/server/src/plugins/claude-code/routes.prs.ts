import type { Hono } from 'hono'
import { z } from 'zod'
import type { CodeForgesInfo, CodeForgeStatus } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { FORGES, forgeOff, remoteOf } from './forge/index.js'
import { ghAccounts } from './gh.js'
import { config } from './store.js'
import { linkPr, prsOf, unlinkPr, watchPr } from './prwatch.js'
import { liveRec } from './runner.js'
import { sessions } from './store.js'

const Body = z.object({ url: z.string().min(1).max(300), on: z.boolean().optional() })

/** Linked pull requests with their watch switch (git-review-50/51), and the provider list with sign-in status (git-review-59). Owner only. */
export function prRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id/prs'
  const id = (c: { req: { param(k: string): string } }) => c.req.param('id')
  // GET /prs is the composer's `#` list (routes.attach.ts); the session's own links are read at /prs/linked.
  app.get(`${B}/linked`, (c) => { const no = denyNonOwner(c); if (no) return no; const s = liveRec(ctx, id(c)) ?? sessions(ctx).get(id(c)); return s ? c.json(prsOf(s)) : c.json({ error: 'No such session' }, 404) })
  app.post(B, async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(linkPr(ctx, id(c), Body.parse(await c.req.json()).url)) })
  app.delete(B, async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(unlinkPr(ctx, id(c), Body.parse(await c.req.json()).url)) })
  app.post(`${B}/watch`, async (c) => { const no = denyNonOwner(c); if (no) return no; const b = Body.parse(await c.req.json()); return c.json(watchPr(ctx, id(c), b.url, b.on !== false)) })
  // Rescan is this same read again: each CLI is asked every time.
  app.get('/api/claude-code/forges', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const accounts = await ghAccounts()
    const out: CodeForgeStatus[] = await Promise.all(Object.values(FORGES).map(async (f) => {
      const problem = await f.problem().catch(() => `${f.cli} could not be run`)
      return { kind: f.kind, label: f.label, cli: f.cli, noun: f.noun, watch: !!f.read || f.kind === 'github', ci: !!f.ci || f.kind === 'github', offer: !forgeOff(f.kind), ...(f.kind === 'github' ? { accounts } : {}), ...(problem ? { problem } : {}) }
    }))
    // The GitHub owners of the owner's repos, for the per-owner account choice.
    const owners = new Set<string>()
    for (const r of config(ctx).repos) { const rm = await remoteOf(r.path).catch(() => undefined); const o = rm?.host === 'github.com' ? rm.path.split('/')[1]?.toLowerCase() : undefined; if (o) owners.add(o) }
    const info: CodeForgesInfo = { forges: out, owners: [...owners].sort() }
    return c.json(info)
  })
}
