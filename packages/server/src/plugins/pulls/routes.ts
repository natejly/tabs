import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { act, listPrs, PR_URL, viewPr } from './pulls.js'

const Url = z.string().regex(PR_URL)
const Act = z.object({ url: Url, action: z.enum(['merge', 'auto-merge', 'ready', 'draft', 'close', 'reopen', 'update-branch']), method: z.enum(['merge', 'squash', 'rebase']).optional() })
const fail = (e: unknown): never => { throw new HttpError(502, String((e as { stderr?: unknown }).stderr ?? (e as Error).message).split('\n')[0]!.slice(0, 200) || 'gh failed') }

/** Owner only: Bots and paired devices never reach these (merge stays an owner press). */
export function pullRoutes(app: Hono, _ctx: Ctx): void {
  app.get('/api/pulls', async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(await listPrs().catch(fail)) })
  app.get('/api/pulls/view', async (c) => { const no = denyNonOwner(c); if (no) return no; const d = await viewPr(Url.parse(c.req.query('url'))).catch(fail); return d ? c.json(d) : c.json({ error: 'Not a pull request' }, 404) })
  app.post('/api/pulls/action', async (c) => { const no = denyNonOwner(c); if (no) return no; const b = Act.parse(await c.req.json()); await act(b.action, b.url, b.method).catch(fail); return c.json({ ok: true }) })
}
