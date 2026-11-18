import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { diffTurn, list, ownWorktree, undoTurn } from './checkpoint.js'
import { commitsSince, diffCommit } from './git.js'
import { repoOf, sessions } from './store.js'

/** Diff v2 owner routes: the turn list, one turn's diff, the commits list and one commit's diff, and Undo turn (owner only: the Bot's `code` tool does not offer it). */
export function checkpointRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id'
  const own = (id: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    if (!ownWorktree(ctx, s)) throw new HttpError(409, 'This session has no worktree of its own, so there are no checkpoints.')
    return s
  }
  const read = async <T>(f: () => Promise<T>, what: string): Promise<T> => { try { return await f() } catch (e) { throw new HttpError(409, `${what}: ${errMsg(e).slice(0, 200)}`) } }
  app.get(`${B}/checkpoints`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id'))
    return c.json({ turns: (await read(() => list(s.cwd, s.id), 'Checkpoints could not be read')).map(({ turn, at }) => ({ turn, at })) })
  })
  app.get(`${B}/diff/turn/:n`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id'))
    const n = Number(c.req.param('n'))
    if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Bad turn')
    return c.json({ base: `Turn ${n}`, files: await read(() => diffTurn(s.cwd, s.id, n), 'The turn diff could not be read') })
  })
  app.get(`${B}/commits`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id'))
    const base = s.result?.baseSha ?? s.ship?.baseSha ?? s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base
    if (!base) throw new HttpError(409, 'This task has no recorded base to compare against.')
    return c.json({ commits: await read(() => commitsSince(s.cwd, base), 'The commits could not be read') })
  })
  app.get(`${B}/diff/commit/:sha`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id'))
    const sha = c.req.param('sha')
    if (!/^[0-9a-f]{7,64}$/.test(sha)) throw new HttpError(400, 'Bad commit')
    return c.json({ base: sha.slice(0, 7), files: await read(() => diffCommit(s.cwd, sha), 'The commit diff could not be read') })
  })
  app.post(`${B}/undo-turn`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id'))
    if (s.live) throw new HttpError(409, 'Stop the session first; its worker is still writing files.')
    const n = Number(((await c.req.json().catch(() => ({}))) as { turn?: unknown }).turn)
    if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Bad turn')
    return c.json({ files: await read(() => undoTurn(s.cwd, s.id, n), 'Undo failed') })
  })
}
