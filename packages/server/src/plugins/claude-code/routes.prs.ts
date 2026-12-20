import type { Hono } from 'hono'
import { z } from 'zod'
import type { CodeForgeStatus } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { FORGES } from './forge/index.js'
import { linkPr, prsOf, unlinkPr, watchPr } from './prwatch.js'
import { liveRec } from './runner.js'
import { sessions } from './store.js'

const Body = z.object({ url: z.string().min(1).max(300), on: z.boolean().optional() })

/** Linked pull requests with their watch switch (git-review-50/51), and the provider list with sign-in status (git-review-59). Owner only. */
export function prRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id/prs'
  const id = (c: { req: { param(k: string): string } }) => c.req.param('id')
  app.get(B, (c) => { const no = denyNonOwner(c); if (no) return no; const s = liveRec(ctx, id(c)) ?? sessions(ctx).get(id(c)); return s ? c.json(prsOf(s)) : c.json({ error: 'No such session' }, 404) })
  app.post(B, async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(linkPr(ctx, id(c), Body.parse(await c.req.json()).url)) })
  app.delete(B, async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(unlinkPr(ctx, id(c), Body.parse(await c.req.json()).url)) })
  app.post(`${B}/watch`, async (c) => { const no = denyNonOwner(c); if (no) return no; const b = Body.parse(await c.req.json()); return c.json(watchPr(ctx, id(c), b.url, b.on !== false)) })
  // Rescan is this same read again: each CLI is asked every time.
  app.get('/api/claude-code/forges', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const out: CodeForgeStatus[] = await Promise.all(Object.values(FORGES).map(async (f) => {
      const problem = await f.problem().catch(() => `${f.cli} could not be run`)
      return { kind: f.kind, label: f.label, cli: f.cli, noun: f.noun, watch: f.kind === 'github', ...(problem ? { problem } : {}) }
    }))
    return c.json(out)
  })
}
