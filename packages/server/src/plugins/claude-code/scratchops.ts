import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeScratchProjectRes } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { secretDest } from './policy.js'
import { addRepo } from './repos.js'
import { liveRec, note, save, settled, stop } from './runner.js'
import { footprint, g, gitDirOf, isScratchDir, removeScratchDir, scratchEnv, scratchRoot } from './scratch.js'
import { addEvent, codeBus, config, noteDeleted, saveConfig, sessions, type Rec } from './store.js'
import { keepStarting } from './unsent.js'

const real = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)
const cur = (ctx: Ctx, id: string): Rec | undefined => liveRec(ctx, id) ?? sessions(ctx).get(id)
/** Test seam: the rename that moves the folder (a test makes it fail with EXDEV to take the cross-volume copy path). */
export const moveEnv = { rename: fs.renameSync as (a: string, b: string) => void }
/** One move or delete per session at a time. */
const busy = new Set<string>()

/** A scratch session by id; anything else is a plain 404/409 so these routes never touch a session of a project. */
export function scratchSession(ctx: Ctx, id: string): Rec {
  const s = cur(ctx, id)
  if (!s) throw new HttpError(404, 'No such session')
  if (!s.scratch) throw new HttpError(409, 'This session is not a scratch session.')
  return s
}

/** Places a project must not go: where the system, the owner's apps and their settings live. */
const SYSTEM_DIRS = ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/Applications', '/opt', '/dev', '/cores', '/Volumes/Macintosh HD']
/** Folders under home that apps own: a project there is lost to a sync or a cleanup, or is read by the app. */
const HOME_APP_DIRS = ['Library', '.config', '.local', '.cache', '.npm', '.cargo', '.rustup', '.nvm', '.pnpm-store']

/**
 * Where a scratch folder may go: an absolute path to a new folder (its parent exists) or an empty one. Refused: a symlink, `/`, the home folder, anything inside .git, a folder of secrets or credentials, the data root,
 * the scratch root, another approved repo, ~/Library and the other app folders under home, system folders, a folder that has files in it, and the scratch folder itself or anything around it.
 * Returns the destination by its real path, and a warning when iCloud Drive syncs it (a repo in a synced folder can be corrupted by the sync).
 */
export function checkDest(ctx: Ctx, raw: unknown, src: string): string {
  return checkDestWarn(ctx, raw, src).dest
}
export function checkDestWarn(ctx: Ctx, raw: unknown, src: string): { dest: string; warning?: string } {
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
  const lo = (x: string): string => x.toLowerCase()
  if (dest === path.parse(dest).root || dest === home) throw new HttpError(400, 'Pick a folder inside your home folder, not the top of it.')
  if (dest.split(path.sep).includes('.git')) throw new HttpError(400, 'Not inside a .git folder.')
  const secret = secretDest(ctx.cfg.dataRoot, dest)
  if (secret) throw new HttpError(400, `That folder is inside a folder of secrets or credentials (${secret}).`)
  if (under(lo(dest), lo(real(ctx.cfg.dataRoot)))) throw new HttpError(400, "That folder is inside Tabs's own data folder.")
  const root = real(scratchRoot(ctx))
  if (under(lo(dest), lo(root)) || under(lo(root), lo(dest))) throw new HttpError(400, 'That folder is the scratch folder area, or contains it.')
  if (SYSTEM_DIRS.some((d) => under(lo(dest), lo(d)))) throw new HttpError(400, 'That is a system folder. Pick a folder in your home folder.')
  const app = HOME_APP_DIRS.find((d) => under(lo(dest), lo(path.join(home, d))))
  if (app) throw new HttpError(400, `~/${app} belongs to your apps and settings. Pick another folder, such as ~/Projects.`)
  const repo = config(ctx).repos.find((r) => under(lo(dest), lo(real(r.path))))
  if (repo) throw new HttpError(400, `That folder is inside the project ${repo.label}. Pick a folder of its own.`)
  const s = real(src)
  if (under(dest, s) || under(s, dest)) throw new HttpError(400, 'That folder is the scratch folder itself, or contains it.')
  if (st && fs.readdirSync(dest).length) throw new HttpError(409, 'That folder is not empty. Pick an empty folder, or make a new one.')
  const synced = ['Desktop', 'Documents'].find((d) => under(lo(dest), lo(path.join(home, d))) && fs.existsSync(path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', d)))
  return { dest, ...(synced ? { warning: `~/${synced} is synced by iCloud Drive, which can corrupt a git repository. A folder such as ~/Projects is safer.` } : {}) }
}

/** The config a fresh `git init` writes, and nothing else. */
const CLEAN_CONFIG = '[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n\tignorecase = true\n\tprecomposeunicode = true\n'
/** Keys of a nested repo's or module's config that start a program or redirect git (filters, hooks, fsmonitor, external diff/merge, aliases, includes, credential helpers, ssh/proxy commands). */
const DANGEROUS = /^(core\.(fsmonitor|hookspath|sshcommand|pager|editor|gitproxy|askpass|attributesfile)|filter\.|diff\.(external|.*\.(command|textconv))|merge\..*\.driver|mergetool\.|difftool\.|credential|alias\.|include|url\.|gpg\.|protocol\.|uploadpack\.|receive\.|remote\..*\.(uploadpack|receivepack|proxy|vcs)|http\.|submodule\..*\.update|sequence\.editor|trailer\..*\.cmd|browser\.|web\.|man\.)/i
/** Unsets the dangerous keys of one config file in place (never runs anything in it: `--file` only reads and writes the file). */
export async function cleanConfigFile(file: string): Promise<void> {
  let raw: string
  try { raw = await g(path.dirname(file), ['config', '--file', file, '--list', '-z', '--name-only']) } catch { fs.rmSync(file, { force: true }); return } // unreadable: drop it
  for (const k of new Set(raw.split('\0').filter(Boolean))) if (DANGEROUS.test(k)) await g(path.dirname(file), ['config', '--file', file, '--unset-all', k]).catch(() => {})
}
const rmIn = (d: string, ...names: string[]): void => { for (const n of names) fs.rmSync(path.join(d, n), { recursive: true, force: true }) }
/** A nested git dir (a `.git` folder inside the worktree, or `modules/<name>` inside the repository): hooks and attributes go, dangerous config keys are unset. */
async function cleanNested(gd: string): Promise<void> {
  rmIn(gd, 'hooks', path.join('info', 'attributes'), path.join('objects', 'info', 'alternates'), path.join('objects', 'info', 'http-alternates'), 'config.worktree')
  await cleanConfigFile(path.join(gd, 'config'))
}
/** Every `.git` folder under `dir` (not inside another .git, not node_modules), bounded. */
function nestedGitDirs(dir: string): string[] {
  const out: string[] = []
  let seen = 0
  const walk = (d: string, depth: number): void => {
    if (depth > 8 || seen > 20_000) return
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      seen++
      if (e.isSymbolicLink() || !e.isDirectory() || e.name === 'node_modules') continue
      const f = path.join(d, e.name)
      if (e.name === '.git') out.push(f)
      else walk(f, depth + 1)
    }
  }
  walk(dir, 0)
  return out
}
/**
 * A worker can plant things in a repository that run or redirect git once the folder becomes a project: a `core.fsmonitor`, a filter or a hook in the config, a hooks folder, an alternates file, attributes in the repo's info folder.
 * The scratch repository is a separate git dir outside the worktree (the worker cannot write there without a card), but before it moves it is reset anyway to what `git init` writes: config, hooks, attributes, alternates and
 * linked-worktree records are replaced; objects, refs and history stay. Submodule configs under `modules/` and nested `.git` folders in the worktree lose their dangerous keys.
 */
export async function sanitizeGitDir(gd: string, worktree?: string): Promise<void> {
  let st: fs.Stats
  try { st = fs.lstatSync(gd) } catch { throw new HttpError(409, 'The scratch folder has no git history to move.') }
  if (!st.isDirectory()) throw new HttpError(409, "The scratch folder's git repository is not a plain folder (a link or a file), so it cannot become a project.")
  rmIn(gd, 'commondir', 'gitdir', 'hooks', 'config', 'config.worktree', 'worktrees', path.join('info', 'attributes'), path.join('objects', 'info', 'alternates'), path.join('objects', 'info', 'http-alternates'))
  fs.mkdirSync(path.join(gd, 'hooks'))
  fs.writeFileSync(path.join(gd, 'config'), CLEAN_CONFIG)
  const mods = path.join(gd, 'modules')
  const walkMods = async (d: string): Promise<void> => {
    let ents: fs.Dirent[] = []
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    if (fs.existsSync(path.join(d, 'config'))) await cleanNested(d)
    for (const e of ents) if (e.isDirectory() && !e.isSymbolicLink() && e.name !== 'objects' && e.name !== 'refs') await walkMods(path.join(d, e.name))
  }
  await walkMods(mods)
  if (worktree) for (const n of nestedGitDirs(worktree)) await cleanNested(n)
}

/** The scratch folder's `.git` must be the plain gitfile Boathouse wrote: `gitdir: <its own repository>`. A worker that rewrote it (with the owner's card) to point elsewhere would make the move adopt another repository. */
function checkGitfile(ctx: Ctx, src: string, id: string): string {
  const gf = path.join(src, '.git')
  let st: fs.Stats
  try { st = fs.lstatSync(gf) } catch { throw new HttpError(409, 'The scratch folder has no git history to move.') }
  const want = gitDirOf(ctx, id)
  const m = st.isFile() && st.size < 4096 ? /^gitdir: (.+)\n?$/.exec(fs.readFileSync(gf, 'utf8')) : null
  if (!m || real(m[1]!) !== real(want)) throw new HttpError(409, "The scratch folder's .git is not the gitfile Tabs made, so it cannot become a project.")
  let gst: fs.Stats
  try { gst = fs.lstatSync(want) } catch { throw new HttpError(409, 'The scratch folder has no git history to move.') }
  if (!gst.isDirectory() || gst.isSymbolicLink()) throw new HttpError(409, "The scratch folder's git repository is not a plain folder.")
  return want
}

/**
 * Turn into project (owner only; the route checks that): the scratch folder and its repository go to `dest`, the repository becoming its `.git`; the folder is added to the approved repos (base `main`, a branch made at the work so far)
 * and the session points at it, still on its `scratch` branch. A session that is running is refused. The agent's saved conversation is keyed by the old folder, so the next message starts a fresh one there (the transcript stays in the tab).
 * Order: place the files (rename, or copy across volumes), approve the repo, and only then delete what is left behind; if anything fails before that, only what this move created is removed and the scratch folder is as it was.
 */
export async function turnIntoProject(ctx: Ctx, id: string, rawDest: unknown, label?: string): Promise<CodeScratchProjectRes> {
  const s0 = scratchSession(ctx, id)
  if (busy.has(id)) throw new HttpError(409, 'Another change to this scratch session is running.')
  busy.add(id)
  try {
    if (s0.live || s0.state === 'queued') throw new HttpError(409, 'Stop the session first. Its folder moves.')
    if (!isScratchDir(ctx, s0.cwd)) throw new HttpError(409, 'The scratch folder is gone or is not where Tabs made it.')
    await settled(id)
    const src = real(s0.cwd)
    const gd = checkGitfile(ctx, src, id)
    for (let n = 0; fs.existsSync(path.join(gd, 'index.lock')); n++) { // a checkpoint or commit is finishing in it
      if (n >= 20) throw new HttpError(409, 'Git is still busy in the scratch folder. Try again in a moment.')
      await new Promise((r) => setTimeout(r, 100))
    }
    const { dest, warning } = checkDestWarn(ctx, rawDest, src)
    await sanitizeGitDir(gd, src) // before any git runs in it as an approved repo
    const destExisted = fs.existsSync(dest)
    const made: string[] = [] // what this move created in dest, so a failure removes exactly that
    let renamed = false
    const undo = (): void => {
      try {
        if (renamed) {
          // The moved work goes back FIRST and is never deleted: put the gitfile back, rename dest to src, and only then recreate the empty folder the owner had picked.
          fs.rmSync(path.join(dest, '.git'), { recursive: true, force: true })
          fs.writeFileSync(path.join(dest, '.git'), `gitdir: ${gd}\n`)
          fs.renameSync(dest, src)
          if (destExisted) fs.mkdirSync(dest)
        } else {
          for (const n of made) fs.rmSync(path.join(dest, n), { recursive: true, force: true })
          if (!destExisted) fs.rmSync(dest, { recursive: true, force: true })
        }
      } catch { /* the scratch folder is still whole when this was a copy; after a rename the project folder is where it was moved */ }
    }
    let head = ''
    let base = 'main'
    let added: Awaited<ReturnType<typeof addRepo>>
    try {
      try { moveEnv.rename(src, dest); renamed = true } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw new HttpError(409, `The folder could not be moved: ${errMsg(e).slice(0, 160)}`)
        fs.mkdirSync(dest, { recursive: true })
        for (const n of fs.readdirSync(src)) { if (n === '.git') continue; made.push(n); fs.cpSync(path.join(src, n), path.join(dest, n), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true }) }
      }
      fs.rmSync(path.join(dest, '.git'), { recursive: true, force: true }) // the gitfile
      made.push('.git')
      fs.cpSync(gd, path.join(dest, '.git'), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
      // The project's main branch is the scratch work as it stands; the session carries on as a task branch (`scratch`) off it, so Commit keeps working and later sessions start from the work so far.
      // A branch called main may already be there (the worker made one): take the next free name rather than touch it.
      const have = new Set((await g(dest, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n'))
      for (let n = 2; have.has(base); n++) base = `main-${n}`
      await g(dest, ['branch', base])
      head = await g(dest, ['rev-parse', 'HEAD'])
      added = await addRepo(ctx, dest, label?.trim() || undefined)
      saveConfig(ctx, { ...config(ctx), repos: config(ctx).repos.map((r) => (r.id === added.repo.id ? { ...r, base } : r)) })
    } catch (e) {
      undo()
      throw e instanceof HttpError ? e : new HttpError(409, errMsg(e).slice(0, 200))
    }
    if (!renamed) fs.rmSync(src, { recursive: true, force: true })
    fs.rmSync(gd, { recursive: true, force: true })
    const c = cur(ctx, id)!
    c.repoId = added.repo.id
    c.cwd = dest
    c.madeWt = dest // Tabs's own checkout still: checkpoints and undo keep working
    delete c.scratch
    delete c.sdkSessionId
    c.contractSent = false
    c.ship = { mode: 'branch', why: 'This project has no remote yet', base, baseSha: head }
    if (c.result) { c.result.base = base; c.result.baseSha = head } // the diff and the facts start from the project as it was handed over
    save(ctx, c, true)
    ctx.audit.log('code_scratch', c.agentId, { sessionId: id, action: 'project', repo: added.repo.id, by: 'owner' })
    note(ctx, c, `Owner turned this scratch folder into the project "${added.repo.label}" at ${dest}.`, { from: 'system' })
    return { repoId: added.repo.id, label: added.repo.label, path: dest, sessionId: id, ...(warning ? { warning } : {}) }
  } finally { busy.delete(id) }
}

/** Delete a scratch session's folder, repository and record. Needs `confirm`; a running or queued session is refused. Returns false (nothing done) without the confirm so the caller can ask. */
export async function deleteScratch(ctx: Ctx, id: string, confirm: boolean): Promise<boolean> {
  const s = scratchSession(ctx, id)
  if (s.live || s.state === 'queued') throw new HttpError(409, 'Stop the session first.')
  if (!confirm) return false
  if (busy.has(id)) throw new HttpError(409, 'Another change to this scratch session is running.')
  busy.add(id)
  try {
    await settled(id) // the stop's own git measuring saves the record when it ends: let it finish, or it would bring the session back
    removeScratchDir(ctx, s.cwd)
    ctx.inbox.retract(`code:${id}`)
    sessions(ctx).del(id)
    noteDeleted(ctx, id)
    keepStarting(ctx, id, undefined)
    ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
    ctx.audit.log('code_scratch', s.agentId, { sessionId: id, action: 'delete', by: 'owner' })
    return true
  } finally { busy.delete(id) }
}

/**
 * The size cap of one scratch session (folder and repository together): checked when a turn ends and every few seconds while a session runs. Over it, the session is stopped with a note; Resume works again once files are deleted.
 * ponytail: a walk per live scratch session per interval; an inotify-style counter if sessions get big.
 */
export async function enforceCap(ctx: Ctx, id: string): Promise<boolean> {
  const s = cur(ctx, id)
  if (!s?.scratch || !isScratchDir(ctx, s.cwd)) return false
  const used = await footprint(ctx, id, scratchEnv.sessionCapBytes)
  if (used <= scratchEnv.sessionCapBytes) return false
  const text = `This scratch folder is over its size limit (${Number.isFinite(used) ? `${Math.round(used / 1024 / 1024)} MB` : 'a very large number of files'} of ${Math.round(scratchEnv.sessionCapBytes / 1024 / 1024)} MB), so the session was stopped. Delete files in it, or turn it into a project, then resume.`
  addEvent(ctx, id, { kind: 'note', text })
  if (s.live) await stop(ctx, id).catch(() => {})
  return true
}
export function startScratchCap(ctx: Ctx): () => void {
  const on = (sid: string, ev: { kind: string; state?: string }): void => { if (ev.kind === 'status' && (ev.state === 'idle' || ev.state === 'failed')) void enforceCap(ctx, sid).catch(() => {}) }
  codeBus.on('event', on)
  let busyT = false
  const t = setInterval(() => {
    if (busyT) return
    busyT = true
    void (async () => { for (const s of sessions(ctx).list()) if (s.scratch && s.live) await enforceCap(ctx, s.id).catch(() => {}) })().finally(() => { busyT = false })
  }, 10_000)
  t.unref()
  return () => { codeBus.off('event', on); clearInterval(t) }
}
