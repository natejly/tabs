import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { ownerOrReviewPhone } from '../claude-code/ownerphone.js'
import { getConfig, REACTIONS, setConfig, type PullsConfig } from './ghrun.js'
import { diffOf, headOf, reviewOf, submitReview, threadAct } from './review.js'
import { guideRoutes } from './guide.js'
import { stackAct, viewStack } from './stack.js'
import { act, edit, prArtifacts, editComment, listPrs, options, previewPr, PR_URL, reactTo, viewPr } from './pulls.js'

const Url = z.string().regex(PR_URL)
const Method = z.enum(['merge', 'squash', 'rebase'])
const Node = z.string().regex(/^[\w=+/-]{1,120}$/)
const Act = z.object({ url: Url, action: z.enum(['merge', 'auto-merge', 'disable-auto', 'ready', 'draft', 'close', 'reopen', 'update-branch', 'revert', 'dequeue', 'delete-branch', 'maintainer-edits', 'approve-workflows']), method: Method.optional(), deleteBranch: z.boolean().optional(), comment: z.string().max(20_000).optional(), rebase: z.boolean().optional(), id: Node.optional(), branch: z.string().regex(/^(?!.*\.\.)[\w./-]{1,200}$/).optional(), sha: z.string().regex(/^[0-9a-f]{7,64}$/).optional(), on: z.boolean().optional() })
  .refine((b) => (b.action !== 'revert' && b.action !== 'dequeue') || !!b.id, 'Needs the pull request id')
  .refine((b) => b.action !== 'delete-branch' || !!b.branch, 'Needs the branch')
  .refine((b) => b.action !== 'approve-workflows' || !!b.sha, 'Needs the commit')
  .refine((b) => (b.action !== 'merge' && b.action !== 'auto-merge') || !!b.sha, 'Needs the commit that was reviewed')
const Edit = z.object({ url: Url, title: z.string().min(1).max(300).optional(), body: z.string().max(60_000).optional(), addLabels: z.array(z.string().min(1).max(100)).max(20).optional(), removeLabels: z.array(z.string().min(1).max(100)).max(20).optional(), addReviewers: z.array(z.string().min(1).max(100)).max(20).optional(), removeReviewers: z.array(z.string().min(1).max(100)).max(20).optional() })
const Cfg = z.object({ mergeMethod: Method, repoMethods: z.record(z.string().regex(/^[\w.-]+\/[\w.-]+$/), Method), machineId: z.string().max(120), mode: z.enum(['off', 'read', 'act']) })
const Draft = z.object({ path: z.string().min(1).max(500), line: z.number().int().min(1).max(10_000_000), startLine: z.number().int().min(1).max(10_000_000).optional(), side: z.enum(['LEFT', 'RIGHT']), body: z.string().min(1).max(20_000) })
const Submit = z.object({ url: Url, prId: Node, sha: z.string().regex(/^[0-9a-f]{7,64}$/), event: z.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']), body: z.string().max(60_000), comments: z.array(Draft).max(200) })
  .refine((b) => b.event !== 'REQUEST_CHANGES' && b.event !== 'COMMENT' || !!b.body.trim() || b.comments.length > 0, 'Say something, or add a line comment')
const ThreadBody = z.discriminatedUnion('kind', [z.object({ kind: z.enum(['resolve', 'unresolve']), id: Node }), z.object({ kind: z.enum(['reply', 'edit']), id: Node, body: z.string().min(1).max(60_000) })])
const fail = (e: unknown): never => {
  if (e instanceof HttpError) throw e
  throw new HttpError(503, String((e as { stderr?: unknown }).stderr ?? (e as Error).message).split('\n')[0]!.slice(0, 200) || 'gh failed')
}

/** Owner only: Bots and paired devices never reach these (merge stays an owner press). */
export function pullRoutes(app: Hono, ctx: Ctx): void {
  const owner = <T>(h: (c: any) => Promise<T>) => async (c: any) => { const no = denyNonOwner(c); if (no) return no; return h(c) } // eslint-disable-line @typescript-eslint/no-explicit-any
  // Reads a paired iPhone may make while "Let a paired phone review code" is on (P05c): the list, one pull request, its diff and review threads. Acting stays owner only.
  const reader = <T>(h: (c: any) => Promise<T>) => async (c: any) => { const no = ownerOrReviewPhone(ctx, c); if (no) return no; return h(c) } // eslint-disable-line @typescript-eslint/no-explicit-any
  app.get('/api/pulls', reader(async (c) => c.json(await listPrs(ctx, z.enum(['open', 'closed', 'merged', 'all']).catch('open').parse(c.req.query('state'))).catch(fail))))
  app.get('/api/pulls/view', reader(async (c) => { const d = await viewPr(ctx, Url.parse(c.req.query('url'))).catch(fail); return d ? c.json(d) : c.json({ error: 'Not a pull request' }, 404) }))
  app.get('/api/pulls/preview', owner(async (c) => { const d = await previewPr(ctx, Url.parse(c.req.query('url'))).catch(fail); return d ? c.json(d) : c.json({ error: 'Not a pull request' }, 404) }))
  app.get('/api/pulls/options', owner(async (c) => c.json(await options(ctx, z.string().regex(/^[\w.-]+\/[\w.-]+$/).parse(c.req.query('repo'))).catch(fail))))
  app.post('/api/pulls/action', owner(async (c) => { const b = Act.parse(await c.req.json()); return c.json({ ok: true, out: await act(ctx, b).catch(fail) }) }))
  app.get('/api/pulls/stack', reader(async (c) => c.json({ stack: await viewStack(ctx, Url.parse(c.req.query('url'))).catch(fail) })))
  app.post('/api/pulls/stack-action', owner(async (c) => {
    const b = z.object({ url: Url, action: z.enum(['merge', 'rebase', 'auto-merge']), method: Method, id: Node.optional(), heads: z.array(z.object({ number: z.number().int(), sha: z.string().regex(/^[0-9a-f]{7,64}$/) })).max(50) }).parse(await c.req.json())
    return c.json({ ok: true, ...(await stackAct(ctx, b).catch(fail)) })
  }))
  app.post('/api/pulls/edit', owner(async (c) => { await edit(ctx, Edit.parse(await c.req.json())).catch(fail); return c.json({ ok: true }) }))
  app.post('/api/pulls/react', owner(async (c) => { const b = z.object({ id: Node, content: z.enum(REACTIONS as [string, ...string[]]), on: z.boolean() }).parse(await c.req.json()); await reactTo(ctx, b.id, b.content, b.on).catch(fail); return c.json({ ok: true }) }))
  app.post('/api/pulls/comment', owner(async (c) => { const b = z.object({ id: Node, body: z.string().min(1).max(60_000) }).parse(await c.req.json()); await editComment(ctx, b.id, b.body).catch(fail); return c.json({ ok: true }) }))
  app.get('/api/pulls/diff', reader(async (c) => c.json({ files: await diffOf(ctx, Url.parse(c.req.query('url')), z.string().regex(/^[0-9a-f]{7,64}$/).optional().parse(c.req.query('commit'))).catch(fail) })))
  app.get('/api/pulls/review', reader(async (c) => c.json(await reviewOf(ctx, Url.parse(c.req.query('url'))).catch(fail))))
  guideRoutes(app, ctx, denyNonOwner)
  app.get('/api/pulls/artifacts', reader(async (c) => c.json(await prArtifacts(ctx, Url.parse(c.req.query('url')), z.coerce.number().int().min(1).max(999).catch(1).parse(c.req.query('page')), z.string().regex(/^[0-9a-f]{7,64}$/).optional().catch(undefined).parse(c.req.query('commit')), z.coerce.number().int().min(1).optional().catch(undefined).parse(c.req.query('html'))).catch(fail))))
  app.get('/api/pulls/head', owner(async (c) => c.json({ sha: await headOf(ctx, Url.parse(c.req.query('url'))).catch(fail) })))
  app.post('/api/pulls/thread', owner(async (c) => { await threadAct(ctx, ThreadBody.parse(await c.req.json())).catch(fail); return c.json({ ok: true }) }))
  app.post('/api/pulls/submit-review', owner(async (c) => {
    const b = Submit.parse(await c.req.json())
    if ((await headOf(ctx, b.url).catch(fail)) !== b.sha) throw new HttpError(409, 'New commits were pushed. Load them before submitting the review.') // the review is of the commit the owner read
    await submitReview(ctx, b.prId, b.event, b.body, b.sha, b.comments).catch(fail)
    return c.json({ ok: true })
  }))
  app.get('/api/pulls/config', owner(async (c) => c.json({ config: getConfig(ctx), projectMethods: await (await import('../claude-code/projectdefaults.js')).projectMergeMethods(ctx), machines: (await import('../claude-code/machines.js')).listCodeMachines(ctx).machines.filter((m) => !m.server && !m.peerId && m.online).map((m) => ({ id: m.id, label: m.label })) })))
  app.put('/api/pulls/config', owner(async (c) => { const b: PullsConfig = Cfg.parse(await c.req.json()); setConfig(ctx, b); return c.json({ config: b }) }))
}
