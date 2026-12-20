import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import * as svc from './service.js'
import { IssueError, TRACKERS, TRACKER_LABEL } from './types.js'

const Tracker = z.enum(TRACKERS as [string, ...string[]]) as z.ZodType<import('./types.js').TrackerKind>
const text = (max: number) => z.string().min(1).max(max)
const Ref = z.object({ tracker: Tracker, scope: text(200), key: text(60), host: z.string().max(253).optional(), accountId: z.string().max(60).optional() })
const Names = z.array(text(100)).max(20).optional()
const PatchBody = z.object({ title: text(300).optional(), body: z.string().max(60_000).optional(), state: text(80).optional(), addLabels: Names, removeLabels: Names, addAssignees: Names, removeAssignees: Names })
const ListBody = z.object({
  state: z.enum(['open', 'closed', 'all']).catch('open'), involvement: z.enum(['all', 'assigned', 'authored', 'mentioned']).catch('all'), sort: z.enum(['updated', 'created']).catch('updated'),
  q: z.string().max(200).optional(), label: z.string().max(100).optional(), assignee: z.string().max(100).optional(), tracker: Tracker.optional(), scope: z.string().max(200).optional(),
})

const fail = (e: unknown): never => {
  if (e instanceof HttpError) throw e
  if (e instanceof IssueError) throw new HttpError(e.status === 400 || e.status === 401 || e.status === 404 ? e.status : 503, e.message)
  const x = e as { stderr?: unknown; message?: string }
  throw new HttpError(503, String(x.stderr ?? x.message ?? 'The tracker did not answer').split('\n')[0]!.slice(0, 240))
}

/** Owner only: the page, its edits and the connections. Bots reach issues through their own tools (tools.ts), never these. */
export function issueRoutes(app: Hono, ctx: Ctx): void {
  const owner = <T>(h: (c: any) => Promise<T>) => async (c: any) => { const no = denyNonOwner(c); if (no) return no; return h(c) } // eslint-disable-line @typescript-eslint/no-explicit-any
  app.get('/api/issues/config', owner(async (c) => c.json({ ...svc.publicConfig(ctx), detected: await svc.detectedScopes(ctx).catch(() => []), trackers: TRACKERS.map((k) => ({ kind: k, label: TRACKER_LABEL[k], caps: svc.impl[k].caps })) })))
  app.post('/api/issues/accounts', owner(async (c) => {
    const b = z.object({ kind: z.enum(['linear', 'jira']), label: z.string().max(60).default(''), site: z.string().max(100).optional(), email: z.string().email().max(200).optional(), token: text(500) }).parse(await c.req.json())
    return c.json({ account: await svc.addAccount(ctx, b) })
  }))
  app.delete('/api/issues/accounts/:id', owner(async (c) => { svc.removeAccount(ctx, c.req.param('id')); return c.json({ ok: true }) }))
  app.post('/api/issues/scopes', owner(async (c) => c.json({ scope: svc.addScope(ctx, z.object({ tracker: Tracker, scope: text(200), host: z.string().max(253).optional(), accountId: z.string().max(60).optional(), title: z.string().max(80).optional() }).parse(await c.req.json())) })))
  app.delete('/api/issues/scopes/:id', owner(async (c) => { svc.removeScope(ctx, c.req.param('id')); return c.json({ ok: true }) }))
  app.get('/api/issues', owner(async (c) => c.json(await svc.list(ctx, ListBody.parse(c.req.query())).catch(fail))))
  app.get('/api/issues/detail', owner(async (c) => c.json(await svc.detail(ctx, Ref.parse(c.req.query())).catch(fail))))
  app.get('/api/issues/by-url', owner(async (c) => {
    const ref = svc.refOfUrl(z.string().max(400).parse(c.req.query('url')))
    if (!ref) throw new HttpError(400, 'That is not an issue address Tabs knows')
    return c.json(await svc.detail(ctx, ref).catch(fail))
  }))
  app.post('/api/issues/update', owner(async (c) => { const b = z.object({ ref: Ref, patch: PatchBody }).parse(await c.req.json()); return c.json(await svc.update(ctx, b.ref, b.patch).catch(fail)) }))
  app.post('/api/issues/comment', owner(async (c) => { const b = z.object({ ref: Ref, body: text(60_000), audience: z.enum(['internal', 'public']).optional() }).parse(await c.req.json()); return c.json(await svc.comment(ctx, b.ref, b.body, b.audience).catch(fail)) }))
  app.post('/api/issues/react', owner(async (c) => { const b = z.object({ ref: Ref, commentId: z.string().regex(/^\d{1,15}$/).optional(), content: z.string().max(20), on: z.boolean() }).parse(await c.req.json()); return c.json(await svc.react(ctx, b.ref, b.commentId, b.content, b.on).catch(fail)) }))
  app.post('/api/issues/create', owner(async (c) => { const b = z.object({ tracker: Tracker, scope: text(200), accountId: z.string().max(60).optional(), title: text(300), body: z.string().max(60_000).optional(), labels: Names }).parse(await c.req.json()); return c.json(await svc.create(ctx, b.tracker, b.scope, b.accountId, { title: b.title, ...(b.body ? { body: b.body } : {}), ...(b.labels ? { labels: b.labels } : {}) }).catch(fail)) }))
  app.get('/api/issues/options', owner(async (c) => { const { key: _k, ...ref } = Ref.partial({ key: true }).parse(c.req.query()); return c.json(await svc.options(ctx, ref as never).catch(fail)) }))
}
