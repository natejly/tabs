import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { liveRec } from './runner.js'
import { sessions } from './store.js'
import { issuesOf, linkIssue, sessionsLinking, unlinkIssue } from './issuelinks.js'

const Link = z.object({ url: z.string().url().max(400), tracker: z.enum(['github', 'gitlab', 'forgejo', 'azure', 'linear', 'jira', 'gitcafe', 'tanstack']), scope: z.string().min(1).max(200), key: z.string().min(1).max(60), displayKey: z.string().min(1).max(60), title: z.string().max(300).optional(), state: z.enum(['open', 'closed']).optional() })

/** Linked issues of a session and the sessions that track an issue (git-review-64). Owner only. */
export function issueLinkRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id/issues'
  const own = <T>(h: (c: any) => T) => (c: any) => { const no = denyNonOwner(c); return no ?? h(c) } // eslint-disable-line @typescript-eslint/no-explicit-any
  app.get(B, own((c) => { const s = liveRec(ctx, c.req.param('id')) ?? sessions(ctx).get(c.req.param('id')); return s ? c.json(issuesOf(s)) : c.json({ error: 'No such session' }, 404) }))
  app.post(B, own(async (c) => c.json(linkIssue(ctx, c.req.param('id'), Link.parse(await c.req.json())))))
  app.delete(B, own(async (c) => c.json(unlinkIssue(ctx, c.req.param('id'), z.object({ url: z.string().max(400) }).parse(await c.req.json()).url))))
  app.get('/api/claude-code/issues/sessions', own((c) => c.json(sessionsLinking(ctx, z.string().url().max(400).parse(c.req.query('url'))))))
}
