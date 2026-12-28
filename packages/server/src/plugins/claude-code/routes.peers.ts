import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { listPeerRows, pairPeer, peerById, peerForMachine, peerOwning, peerView, relay, retryPeer, silentPeers, unlinkPeer } from './peers.js'
import { sessions, wasDeleted } from './store.js'
import type { Principal } from '@boathouse/protocol'
import { denyPhoneMode, ownerOrPhone, PHONE_APPROVAL_PATH, PHONE_SESSION_PATH } from './ownerphone.js'
import { acceptSession, moveSession, type Handover } from './move.js'
import { acceptContinue, ContinueBody, continueOnMachine } from './movecode.js'

const who = (c: { get(k: string): unknown }): string => { const p = c.get('principal') as Principal | undefined; return p?.kind === 'owner' ? p.via ?? 'owner' : 'device' }
/** What a linked server may be asked for through `relay`: coding routes and approval answers, nothing else. */
const RELAYABLE = /^\/api\/(claude-code|approvals)\//

/** Routes under `sessions/` that are about this server's own list, not one session. */
const LIST_ROUTES = new Set(['pin-order', 'manual-order'])
const cut = (s: string): string => (s.length > 30 ? `${s.slice(0, 29)}…` : s)
/** Under 160 characters whatever the names are: the app shows a longer error as "Something went wrong." (lib/visibility.ts). */
export const couldNotAsk = (names: readonly string[]): string => {
  const more = names.length - 2
  return `This session is not on this server. Could not ask ${names.slice(0, 2).map(cut).join(more > 0 ? ', ' : ' or ')}${more > 0 ? ` and ${more} more` : ''}, so it may be there.`
}

/** A request for a session another server owns goes to that server; undefined = this server's own (or nothing linked), carry on. Called first by the session middleware (routes.machines.ts). */
export async function ownedElsewhere(ctx: Ctx, c: Context): Promise<Response | undefined> {
  if (!listPeerRows(ctx).length) return undefined
  const id = new URL(c.req.url).pathname.split('/')[4] // /api/claude-code/sessions/<id>/...
  if (!id || LIST_ROUTES.has(id)) return undefined
  const p = await peerOwning(ctx, id)
  const silent = p || sessions(ctx).get(id) || wasDeleted(ctx, id) ? [] : silentPeers(ctx)
  if (!p && !silent.length) return undefined
  const pathname = new URL(c.req.url).pathname
  const no = PHONE_SESSION_PATH.test(pathname) ? ownerOrPhone(ctx, c) : denyNonOwner(c) ?? denyPhoneMode(ctx, c, pathname); if (no) return p ? no : undefined
  // Not here, and not known to be gone: 502 like any unreachable peer, so a client keeps trying instead of dropping the session as deleted.
  if (!p) return c.json({ error: 'peer_offline', message: couldNotAsk(silent.map((x) => x.name)), detail: silent.map((x) => x.why).join('\n').slice(0, 2000) }, 502)
  return relay(ctx, p, c, pathname)
}

/**
 * Linked servers (peers): sessions owned by another computer's Tabs server, reached through it. Registered before the session routes so a request for a session this server does not own
 * goes to the server that does; everything else (a session of this server's own) falls through unchanged. Owner only: the link holds an owner-grant token for the other server.
 */
export function peerRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/peers', (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(listPeerRows(ctx).map((p) => peerView(ctx, p)))
  })
  app.post('/api/claude-code/peers', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ url: z.string().url().max(500), code: z.string().min(4).max(64), name: z.string().max(60).optional() }).parse(await c.req.json().catch(() => null))
    return c.json(peerView(ctx, await pairPeer(ctx, b, who(c))))
  })
  app.post('/api/claude-code/peers/:id/retry', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(peerView(ctx, await retryPeer(ctx, c.req.param('id'))))
  })
  app.delete('/api/claude-code/peers/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    await unlinkPeer(ctx, c.req.param('id'), who(c))
    return c.json({ ok: true })
  })
  // Hand a session this server drives on another computer to the Tabs server on that computer (it keeps going when this one closes). Exactly one process throughout: see move.ts.
  app.post('/api/claude-code/sessions/:id/move', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await moveSession(ctx, c.req.param('id'), who(c)))
  })
  // The receiving end of that hand-over (also reached through a code-scoped link).
  app.post('/api/claude-code/accept-session', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await acceptSession(ctx, (await c.req.json().catch(() => null)) as Handover))
  })
  // Continue a session on another computer's Tabs server with its code (commits, edits, new files) in a new worktree there: see movecode.ts. The sender says whether the project may be cloned there.
  app.post('/api/claude-code/sessions/:id/continue-on-machine', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ target: z.string().min(1).max(200), clone: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null))
    if (!b.success) throw new HttpError(400, 'Name the computer to continue on')
    return c.json(await continueOnMachine(ctx, c.req.param('id'), b.data, who(c)))
  })
  app.post('/api/claude-code/accept-continue', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = ContinueBody.safeParse(await c.req.json().catch(() => null))
    if (!b.success) throw new HttpError(400, 'Not a session handover')
    return c.json(await acceptContinue(ctx, b.data))
  })
  // Any coding/approval route of a linked server, by path: how the app answers an approval card from a session another server owns.
  app.all('/api/claude-code/peers/:id/relay/*', async (c) => {
    const path = new URL(c.req.url).pathname.replace(/^.*\/relay/, '')
    const no = PHONE_APPROVAL_PATH.test(path) ? ownerOrPhone(ctx, c) : denyNonOwner(c) ?? denyPhoneMode(ctx, c, path); if (no) return no // a paired phone answers a linked server's approval card, nothing else
    const p = peerById(ctx, c.req.param('id'))
    if (!p) throw new HttpError(404, 'No such linked server')
    if (!RELAYABLE.test(path) || path.includes('..')) throw new HttpError(403, 'Not available through a linked server')
    return relay(ctx, p, c, path)
  })
  // The start box browses and lists folders of the chosen computer: when that computer has its own server, ask it.
  const folder = async (c: Parameters<Parameters<Hono['use']>[1]>[0], next: () => Promise<void>) => {
    const p = peerForMachine(ctx, c.req.query('machineId'))
    if (!p) return next()
    const no = denyNonOwner(c); if (no) return no
    const q = new URLSearchParams(new URL(c.req.url).search); q.delete('machineId')
    return relay(ctx, p, c, new URL(c.req.url).pathname, { query: q })
  }
  app.use('/api/claude-code/browse', folder)
  app.use('/api/claude-code/repos/candidates', folder)
}
