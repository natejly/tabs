import type { Context, Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import { ownerOrReviewPhone } from './ownerphone.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { applyMove, canCheckpoint, NO_CHECKPOINTS, diffTurns, ownerFolder, noteFor, previewMove, redoOf, refs, setUndoNote, turnsOf, type Opts } from './checkpoint.js'
import { sharedWorktree } from './finish.js'
import { commitsSince, diffCommit, type GitRun } from './git.js'
import { diffTarget, tagRepos } from './diffrepo.js'
import { gitOf, onOtherComputer } from './remotefiles.js'
import { addEvent, repoOf, sessions } from './store.js'

const FOLDER_NOTE = 'This session works in your own folder, not a worktree Tabs made. Anything you changed there while a turn ran is part of that turn.'

/** Diff v2 owner routes: the turn list, one turn's diff, the commits list and one commit's diff, and Undo / Redo turn with a dry run (owner only: the Bot's `code` tool does not offer them). */
export function checkpointRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id'
  const own = (id: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    if (onOtherComputer(ctx, s) || !canCheckpoint(ctx, s)) throw new HttpError(409, 'Turns are not recorded for this session (its folder is on another computer, or missing, or too wide to snapshot).')
    return s
  }
  const ownerNote = (ctx: Ctx, id: string): Pick<Opts, 'note'> => { const s = sessions(ctx).get(id); return s && ownerFolder(ctx, s) ? { note: FOLDER_NOTE } : {} }
  const read = async <T>(f: () => Promise<T>, what: string): Promise<T> => { try { return await f() } catch (e) { throw new HttpError(409, `${what}: ${errMsg(e).slice(0, 300)}`) } }
  const opts = (id: string): Opts => ({ ...ownerNote(ctx, id), isLive: () => !!sessions(ctx).get(id)?.live, isShared: () => { const s = sessions(ctx).get(id); return !s || sharedWorktree(ctx, s) } })
  /** Commits and one commit's diff work on any computer: a session's git is read where its folder is. */
  const gitSession = (id: string, repo?: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    if (!onOtherComputer(ctx, s)) { const t = diffTarget(s, repo); return { s: own(id), g: (t?.cwd ?? s.cwd) as string | GitRun, base: t ? t.base : undefined, picked: !!t } } // `?repo=` reads another repository of a multi-repository session
    if (s.vcs === 'none') throw new HttpError(409, 'Not a git folder: there are no commits.')
    return { s, g: gitOf(ctx, s), base: undefined, picked: false }
  }
  const turnOf = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Bad turn'); return n }
  app.get(`${B}/checkpoints`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const known = sessions(ctx).get(c.req.param('id'))
    if (known && onOtherComputer(ctx, known)) return c.json({ turns: [], latest: null, redo: null, none: 'Turn checkpoints are not recorded for a session on another computer. The Diff and Commits views read its git there.' })
    // A read, not an error: the tab asks for every session. `none` says why the list is empty.
    if (known && !canCheckpoint(ctx, known)) return c.json({ turns: [], latest: null, redo: null, none: NO_CHECKPOINTS })
    const s = own(c.req.param('id'))
    const rs = await read(() => refs(s.cwd, s.id), 'Checkpoints could not be read')
    const done = turnsOf(rs).filter((t) => t.pre && t.end)
    const r = redoOf(rs)
    return c.json({ turns: done.map((t) => ({ turn: t.turn, at: t.end!.at })), latest: done.length ? done[done.length - 1]!.turn : null, redo: r ? { at: r.at, turn: r.turn } : null })
  })
  app.get(`${B}/diff/turn/:n`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = own(c.req.param('id'))
    const n = turnOf(c.req.param('n'))
    return c.json({ base: `Turn ${n}`, files: tagRepos(s, await read(() => diffTurns(s.cwd, s.id, n, n, { ignoreWs: c.req.query('ws') === '1', only: c.req.query('file') }), 'The turn diff could not be read')) })
  })
  // A run of turns: the start of `from` to the end of `to`.
  app.get(`${B}/diff/turns`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = own(c.req.param('id'))
    const from = turnOf(c.req.query('from')), to = turnOf(c.req.query('to'))
    if (from > to) throw new HttpError(400, 'The first turn comes after the last')
    return c.json({ base: from === to ? `Turn ${from}` : `Turns ${from}-${to}`, files: tagRepos(s, await read(() => diffTurns(s.cwd, s.id, from, to, { ignoreWs: c.req.query('ws') === '1', only: c.req.query('file') }), 'The turn diff could not be read')) })
  })
  app.get(`${B}/commits`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const { s, g, base: picked, picked: other } = gitSession(c.req.param('id'), c.req.query('repo'))
    const base = other ? picked : s.result?.baseSha ?? s.ship?.baseSha ?? s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base
    if (!base) throw new HttpError(409, 'This task has no recorded base to compare against.')
    return c.json({ commits: await read(() => commitsSince(g, base), 'The commits could not be read') })
  })
  app.get(`${B}/diff/commit/:sha`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const { g } = gitSession(c.req.param('id'), c.req.query('repo'))
    const sha = c.req.param('sha')
    if (!/^[0-9a-f]{7,64}$/.test(sha)) throw new HttpError(400, 'Bad commit')
    return c.json({ base: sha.slice(0, 7), files: await read(() => diffCommit(g, sha, c.req.query('file')), 'The commit diff could not be read') })
  })
  // Dry run: exactly which files an undo (or redo) would restore, remove, leave alone, or be blocked by.
  app.get(`${B}/undo-plan`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id'))
    const redo = c.req.query('kind') === 'redo'
    return c.json(await read(() => previewMove(s.cwd, s.id, redo ? 'redo' : 'undo', redo ? undefined : turnOf(c.req.query('turn')), opts(s.id)), 'Undo cannot run'))
  })
  const apply = (kind: 'undo' | 'redo') => async (c: Context) => {
    const no = denyNonOwner(c); if (no) return no
    const s = own(c.req.param('id') ?? '')
    const n = kind === 'undo' ? turnOf(((await c.req.json().catch(() => ({}))) as { turn?: unknown }).turn) : undefined
    const r = await read(() => applyMove(s.cwd, s.id, kind, n, opts(s.id)), kind === 'undo' ? 'Undo failed' : 'Redo failed')
    const text = noteFor(kind, n, r)
    addEvent(ctx, s.id, { kind: 'note', text }) // the log; the next turn's brief starts with it too
    setUndoNote(s.id, text)
    return c.json({ restore: r.restore, remove: r.remove, skipped: r.skipped, notes: r.notes })
  }
  app.post(`${B}/undo-turn`, apply('undo') as never)
  app.post(`${B}/redo-turn`, apply('redo') as never)
}
