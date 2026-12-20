import fs from 'node:fs'
import path from 'node:path'
import type { CodeProjectRepo, CodeRepo, CodeTaskRepo } from '@boathouse/protocol'
import { HttpError } from '../../util.js'
import { prune } from './checkpoint.js'
import { BRANCH_NAME, addWorktree, git, removeWorktree, resolveBase } from './git.js'
import { projectRepos, vcsOf } from './multirepo.js'

/**
 * A multi-repository worktree session (T3 task folders): `<parent>/<branch leaf>/<project folder name>` mirrors the project, with one worktree per chosen repository on the session's branch.
 * Repositories inside the project sit at their relative path; tracked folders outside it sit beside the project folder (the agent is given them as extra folders). In a plain project folder every other file is a link to the original, so editing it affects all threads.
 * The project's own repository, when it is one, is the session's own worktree (cwd); the rest are `taskRepos`.
 */
const SKIP_LINK = new Set(['.git', '.claude/worktrees'])
const segName = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^-+/, '').slice(0, 64) || 'repo'

/** Where a repository's worktree goes in the task folder. */
export const destFor = (project: CodeRepo, r: Pick<CodeProjectRepo, 'name' | 'path' | 'inside'>, projectPath: string, root: string): string =>
  r.inside ? path.join(projectPath, path.relative(project.path, r.path)) : path.join(root, segName(r.name))

/** Mirror the project folder's other files into `dest` as links; `taken` are the repositories' own relative paths (they get worktrees instead). */
function linkRest(src: string, dest: string, taken: string[], rel = ''): void {
  for (const e of fs.readdirSync(src)) {
    const r = rel ? `${rel}/${e}` : e
    if (SKIP_LINK.has(r) || taken.includes(r)) continue
    const to = path.join(dest, e)
    if (fs.existsSync(to)) continue
    if (taken.some((t) => t.startsWith(`${r}/`))) { fs.mkdirSync(to, { recursive: true }); linkRest(path.join(src, e), to, taken, r); continue }
    try { fs.symlinkSync(path.join(src, e), to) } catch { /* a file that cannot be linked is simply absent */ }
  }
}

/** The thread's base for one repository: the branch it was asked to start from when the repository has it, else that repository's own default. */
async function baseFor(r: { path: string; configured?: string }, wanted: string | undefined, signal?: AbortSignal): Promise<string> {
  const has = (b: string): Promise<boolean> => git(r.path, ['rev-parse', '-q', '--verify', b]).then(() => true, () => false)
  const bare = wanted?.replace(/^origin\//, '')
  let want = ''
  if (bare && (await has(bare) || await has(`origin/${bare}`))) want = bare
  if (!want) {
    const head = (await git(r.path, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim().replace(/^origin\//, '')
    const cur = (await git(r.path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim()
    want = r.configured?.replace(/^origin\//, '') || head || (cur && cur !== 'HEAD' ? cur : 'main')
  }
  return (await resolveBase(r.path, want, signal)).ref
}

export interface MadeTask { root: string; projectPath: string; primary?: { path: string; branch: string }; repos: CodeTaskRepo[]; extraDirs: string[] }

const undoOne = async (src: string, dir: string, branch: string, sid: string): Promise<void> => { await removeWorktree(src, dir, sid).then(() => git(src, ['branch', '-d', branch])).catch(() => {}) }

/**
 * Builds the task folder. `selected` are repository paths from the project's own list (anything else is refused). A failure takes back what this call made (unforced: git keeps anything it could lose).
 * `primaryBase` is the resolved base of the project's own repository; `base` the branch the thread was asked to start from.
 */
export async function createTaskFolder(project: CodeRepo, o: { branch: string; base?: string; primaryBase?: string; parent: string; selected: string[]; signal?: AbortSignal; sid: string }): Promise<MadeTask> {
  if (!BRANCH_NAME.test(o.branch) || o.branch.length > 120) throw new HttpError(400, 'Branch name must be letters, digits, dot, dash, underscore or slash.')
  const list = await projectRepos(project)
  const chosen: CodeProjectRepo[] = []
  for (const p of o.selected) {
    const hit = list.repos.find((r) => !r.primary && r.path === p)
    if (!hit) throw new HttpError(400, 'That folder is not one of this project\'s repositories.')
    if (hit.empty) throw new HttpError(400, `${hit.name} has no commits yet, so it cannot get a worktree.`)
    if (!chosen.includes(hit)) chosen.push(hit)
  }
  const gitProject = vcsOf(project) === 'git'
  if (!gitProject && !chosen.length) throw new HttpError(400, 'Pick at least one repository: a worktree of a folder that is not a repository would hold none of them.')
  for (const r of chosen) if (await git(r.path, ['rev-parse', '-q', '--verify', `refs/heads/${o.branch}`]).then(() => true, () => false)) throw new HttpError(409, `${r.name} already has a branch named ${o.branch}. Pick another branch name.`)
  const root = path.join(o.parent, o.branch.split('/').pop()!)
  if (fs.existsSync(root) && fs.readdirSync(root).length) throw new HttpError(409, `${root} already exists and is not empty.`)
  const projectPath = path.join(root, segName(path.basename(project.path)))
  fs.mkdirSync(projectPath, { recursive: true })
  const made: { src: string; dir: string }[] = []
  const repos: CodeTaskRepo[] = []
  let primary: MadeTask['primary']
  try {
    if (gitProject) {
      const m = await addWorktree(project.path, o.branch, o.primaryBase ?? await baseFor({ path: project.path, configured: project.base }, o.base, o.signal), { dir: root, leaf: path.basename(projectPath), ...(o.signal ? { signal: o.signal } : {}) }, false, o.sid)
      made.push({ src: project.path, dir: m.path }); primary = { path: m.path, branch: m.branch }
    } else linkRest(project.path, projectPath, chosen.filter((r) => r.inside).map((r) => path.relative(project.path, r.path).split(path.sep).join('/')))
    for (let i = 0; i < chosen.length; i += 4) { // a few checkouts at once: enough to finish together, few enough to leave git's slots to running threads
      await Promise.all(chosen.slice(i, i + 4).map(async (r) => {
        const dest = destFor(project, r, projectPath, root)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const base = await baseFor({ path: r.path }, o.base, o.signal)
        const m = await addWorktree(r.path, o.branch, base, { dir: path.dirname(dest), leaf: path.basename(dest), ...(o.signal ? { signal: o.signal } : {}) }, false, o.sid)
        made.push({ src: r.path, dir: m.path })
        repos.push({ name: r.name, path: r.path, cwd: m.path, branch: m.branch, base })
      }))
    }
  } catch (e) {
    for (const m of made.reverse()) await undoOne(m.src, m.dir, o.branch, o.sid)
    await dropFolder(root)
    throw e instanceof HttpError ? e : new HttpError(o.signal?.aborted ? 409 : 400, o.signal?.aborted ? 'Cancelled: the worktree setup was stopped, and nothing was started.' : (e as Error).message.slice(0, 400))
  }
  repos.sort((a, b) => chosen.findIndex((c) => c.name === a.name) - chosen.findIndex((c) => c.name === b.name))
  return { root, projectPath, ...(primary ? { primary } : {}), repos, extraDirs: repos.filter((r) => !r.cwd.startsWith(`${projectPath}${path.sep}`)).map((r) => r.cwd) }
}

/** Remove the links and the empty folders of a task folder; anything real left in it stays. */
export async function dropFolder(root: string): Promise<void> {
  const walk = (d: string): void => {
    let es: fs.Dirent[]
    try { es = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const f = path.join(d, e.name)
      if (e.isSymbolicLink()) fs.rmSync(f, { force: true })
      else if (e.isDirectory()) { if (fs.existsSync(path.join(f, '.git'))) continue; walk(f); try { fs.rmdirSync(f) } catch { /* it still holds work: it stays */ } }
    }
  }
  walk(root)
  try { fs.rmdirSync(root) } catch { /* not empty */ }
}

/** Add one more repository of the project to a running task folder, on the session's branch. */
export async function addTaskRepo(project: CodeRepo, s: { id: string; cwd: string; taskFolder: string; taskRepos?: CodeTaskRepo[]; branch?: string }, p: string, base?: string): Promise<CodeTaskRepo> {
  const branch = s.taskRepos?.[0]?.branch ?? s.branch
  if (!branch) throw new HttpError(409, 'This session has no task branch.')
  const list = await projectRepos(project)
  const hit = list.repos.find((r) => !r.primary && r.path === p)
  if (!hit) throw new HttpError(400, 'That folder is not one of this project\'s repositories.')
  if (hit.empty) throw new HttpError(400, `${hit.name} has no commits yet, so it cannot get a worktree.`)
  if (s.taskRepos?.some((r) => r.path === hit.path)) throw new HttpError(409, `${hit.name} is already in this task folder.`)
  if (await git(hit.path, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`]).then(() => true, () => false)) throw new HttpError(409, `${hit.name} already has a branch named ${branch}.`)
  const dest = destFor(project, hit, s.cwd, s.taskFolder)
  const st = fs.lstatSync(dest, { throwIfNoEntry: false })
  if (st?.isSymbolicLink()) fs.rmSync(dest, { force: true }) // a plain project linked this folder in: the link gives way to the worktree
  else if (st && (!st.isDirectory() || fs.readdirSync(dest).length)) throw new HttpError(409, `${dest} already exists and is not empty.`)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const b = await baseFor({ path: hit.path }, base ?? s.taskRepos?.[0]?.base)
  const m = await addWorktree(hit.path, branch, b, { dir: path.dirname(dest), leaf: path.basename(dest) }, false, s.id)
  return { name: hit.name, path: hit.path, cwd: m.path, branch: m.branch, base: b }
}

/** Take the session's extra worktrees back (plain remove, never forced: a dirty or unmerged one stays) and clear the task folder's links. Returns what git kept. */
export async function removeTaskRepos(s: { id: string; taskFolder?: string; taskRepos?: CodeTaskRepo[] }): Promise<string[]> {
  const kept: string[] = []
  for (const r of s.taskRepos ?? []) {
    if (fs.existsSync(r.cwd)) {
      try { await removeWorktree(r.path, r.cwd, s.id) } catch { kept.push(r.cwd); continue }
    } else await git(r.path, ['worktree', 'prune']).catch(() => {})
    await git(r.path, ['branch', '-d', r.branch]).catch(() => {})
    await prune(r.path, s.id).catch(() => {})
  }
  if (s.taskFolder && !kept.length) await dropFolder(s.taskFolder)
  return kept
}
