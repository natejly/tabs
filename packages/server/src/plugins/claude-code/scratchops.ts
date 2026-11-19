import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeScratchProjectRes } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { secretDest } from './policy.js'
import { addRepo } from './repos.js'
import { liveRec, note, save, settled } from './runner.js'
import { g, isScratchDir, removeScratchDir, scratchRoot } from './scratch.js'
import { config, saveConfig, sessions, type Rec } from './store.js'

const real = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)
const cur = (ctx: Ctx, id: string): Rec | undefined => liveRec(ctx, id) ?? sessions(ctx).get(id)
/** One move or delete per session at a time. */
const busy = new Set<string>()

/** A scratch session by id; anything else is a plain 404/409 so these routes never touch a session of a project. */
export function scratchSession(ctx: Ctx, id: string): Rec {
  const s = cur(ctx, id)
  if (!s) throw new HttpError(404, 'No such session')
  if (!s.scratch) throw new HttpError(409, 'This session is not a scratch session.')
  return s
}

/**
 * Where a scratch folder may go: an absolute path to a new folder (its parent exists) or an empty one. Refused: a symlink, `/`, the home folder, anything inside .git, a folder of secrets or credentials,
 * the data root (the scratch root is inside it), a folder that has files in it, and the scratch folder itself or anything around it. Returns the destination by its real path.
 */
export function checkDest(ctx: Ctx, raw: unknown, src: string): string {
  if (typeof raw !== 'string' || !path.isAbsolute(raw) || raw.includes('\0') || raw.length > 1000) throw new HttpError(400, 'Pick a folder (an absolute path).')
  const want = path.resolve(raw)
  let dest: string
  let st: fs.Stats | undefined
  try { st = fs.lstatSync(want) } catch { /* new folder */ }
  if (st) {
    if (st.isSymbolicLink()) throw new HttpError(400, 'Pick a real folder, not a link to one.')
    if (!st.isDirectory()) throw new HttpError(400, 'That is not a folder.')
    dest = real(want)
  } else {
    let parent: string
    try { parent = real(path.dirname(want)); if (!fs.statSync(parent).isDirectory()) throw new Error('x') } catch { throw new HttpError(400, 'The folder above that one does not exist.') }
    dest = path.join(parent, path.basename(want))
  }
  const home = real(os.homedir())
  if (dest === path.parse(dest).root || dest === home) throw new HttpError(400, 'Pick a folder inside your home folder, not the top of it.')
  if (dest.split(path.sep).includes('.git')) throw new HttpError(400, 'Not inside a .git folder.')
  const secret = secretDest(ctx.cfg.dataRoot, dest)
  if (secret) throw new HttpError(400, `That folder is inside a folder of secrets or credentials (${secret}).`)
  if (under(dest, real(ctx.cfg.dataRoot)) || under(dest, real(scratchRoot(ctx)))) throw new HttpError(400, "That folder is inside Boathouse's own data folder.")
  const s = real(src)
  if (under(dest, s) || under(s, dest)) throw new HttpError(400, 'That folder is the scratch folder itself, or contains it.')
  if (st && fs.readdirSync(dest).length) throw new HttpError(409, 'That folder is not empty. Pick an empty folder, or make a new one.')
  return dest
}

/** The config a fresh `git init` writes, and nothing else. */
const CLEAN_CONFIG = '[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n\tignorecase = true\n\tprecomposeunicode = true\n'
/**
 * A worker could write anywhere in its folder, `.git` included (the worktree rules allow it): a `core.fsmonitor`, a filter or a hook in `.git/config`, a hooks folder, an alternates file or a `.git` that is a link would all run or read
 * something once the folder becomes an approved repo that Boathouse runs git in. So before it moves, `.git` must be a plain folder and is reset to what `git init` writes: config, hooks and alternates are replaced; objects, refs and history stay.
 */
export function sanitizeGitDir(src: string): void {
  const gd = path.join(src, '.git')
  let st: fs.Stats
  try { st = fs.lstatSync(gd) } catch { throw new HttpError(409, 'The scratch folder has no git history to move.') }
  if (!st.isDirectory()) throw new HttpError(409, "The scratch folder's .git is not a plain folder (a link or a file), so it cannot become a project.")
  for (const f of ['commondir', 'gitdir', path.join('objects', 'info', 'alternates'), path.join('objects', 'info', 'http-alternates')]) if (fs.existsSync(path.join(gd, f))) fs.rmSync(path.join(gd, f), { force: true, recursive: true })
  fs.rmSync(path.join(gd, 'hooks'), { recursive: true, force: true })
  fs.mkdirSync(path.join(gd, 'hooks'))
  fs.rmSync(path.join(gd, 'config'), { recursive: true, force: true })
  fs.rmSync(path.join(gd, 'config.worktree'), { force: true })
  fs.writeFileSync(path.join(gd, 'config'), CLEAN_CONFIG)
}

/**
 * Turn into project (owner only; the route checks that): move the scratch repo to `dest`, add it to the approved repos (base `main`, a branch made at the work so far) and point the session at it, still on its `scratch` branch.
 * A session that is running is refused (its folder would move under it). The agent's saved conversation is keyed by the old folder, so the next message starts a fresh one there (the transcript stays in the tab).
 * Moves with a rename; across volumes it copies and then removes the scratch folder. Any failure after the move puts the folder back.
 */
export async function turnIntoProject(ctx: Ctx, id: string, rawDest: unknown, label?: string): Promise<CodeScratchProjectRes> {
  const s0 = scratchSession(ctx, id)
  if (busy.has(id)) throw new HttpError(409, 'Another change to this scratch session is running.')
  busy.add(id)
  try {
    if (s0.live || s0.state === 'queued') throw new HttpError(409, 'Stop the session first. Its folder moves.')
    if (!isScratchDir(ctx, s0.cwd)) throw new HttpError(409, 'The scratch folder is gone or is not where Boathouse made it.')
    const src = real(s0.cwd)
    for (let n = 0; fs.existsSync(path.join(src, '.git', 'index.lock')); n++) { // a checkpoint or commit is finishing in it
      if (n >= 20) throw new HttpError(409, 'Git is still busy in the scratch folder. Try again in a moment.')
      await new Promise((r) => setTimeout(r, 100))
    }
    const dest = checkDest(ctx, rawDest, src)
    sanitizeGitDir(src) // before any git runs in it as an approved repo
    try { fs.renameSync(src, dest) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw new HttpError(409, `The folder could not be moved: ${errMsg(e).slice(0, 160)}`)
      try { fs.cpSync(src, dest, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true }) } catch (x) { fs.rmSync(dest, { recursive: true, force: true }); throw new HttpError(409, `The folder could not be copied: ${errMsg(x).slice(0, 160)}`) }
      fs.rmSync(src, { recursive: true, force: true })
    }
    let added: Awaited<ReturnType<typeof addRepo>>
    let head = ''
    try {
      // The project's main branch is the scratch work as it stands; the session carries on as a task branch (`scratch`) off it, so Commit keeps working and later sessions start from the work so far.
      await g(dest, ['branch', 'main'])
      head = await g(dest, ['rev-parse', 'HEAD'])
      added = await addRepo(ctx, dest, label?.trim() || undefined)
      saveConfig(ctx, { ...config(ctx), repos: config(ctx).repos.map((r) => (r.id === added.repo.id ? { ...r, base: 'main' } : r)) })
    } catch (e) {
      try { fs.renameSync(dest, src) } catch { /* across volumes it is already copied: leave the project folder, say so */ }
      throw e instanceof HttpError ? e : new HttpError(409, errMsg(e).slice(0, 200))
    }
    const c = cur(ctx, id)!
    c.repoId = added.repo.id
    c.cwd = dest
    c.madeWt = dest // Boathouse's own checkout still: checkpoints and undo keep working
    delete c.scratch
    delete c.sdkSessionId
    c.contractSent = false
    c.ship = { mode: 'branch', why: 'This project has no remote yet', base: 'main', baseSha: head }
    if (c.result) { c.result.base = 'main'; c.result.baseSha = head } // the diff and the facts start from the project as it was handed over
    save(ctx, c, true)
    ctx.audit.log('code_scratch', c.agentId, { sessionId: id, action: 'project', repo: added.repo.id, by: 'owner' })
    note(ctx, c, `Owner turned this scratch folder into the project "${added.repo.label}" at ${dest}.`, { from: 'system' })
    return { repoId: added.repo.id, label: added.repo.label, path: dest, sessionId: id }
  } finally { busy.delete(id) }
}

/** Delete a scratch session's folder and record. Needs `confirm`; a running session is refused. Returns false (nothing done) without the confirm so the caller can ask. */
export async function deleteScratch(ctx: Ctx, id: string, confirm: boolean): Promise<boolean> {
  const s = scratchSession(ctx, id)
  if (s.live) throw new HttpError(409, 'Stop the session first.')
  if (!confirm) return false
  if (busy.has(id)) throw new HttpError(409, 'Another change to this scratch session is running.')
  await settled(id) // the stop's own git measuring saves the record when it ends: let it finish, or it would bring the session back
  removeScratchDir(ctx, s.cwd)
  ctx.inbox.retract(`code:${id}`)
  sessions(ctx).del(id)
  ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
  ctx.audit.log('code_scratch', s.agentId, { sessionId: id, action: 'delete', by: 'owner' })
  return true
}
