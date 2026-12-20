import fs from 'node:fs'
import path from 'node:path'
import { CODE_TASK_REPOS_DEFAULT_MAX, CODE_TRACKED_FOLDERS_MAX, type CodeProjectRepo, type CodeProjectRepos, type CodeRepo } from '@boathouse/protocol'
import { git } from './git.js'
import { readIgnoreRepositories } from './projectfile.js'

/**
 * Multi-repository projects (T3 "Projects with several repositories"). A project may be a plain folder of repositories, a repository next to others, or a repository with extra folders.
 * Repositories are found inside the project folder one level down, plus one level deeper inside folders that are not repositories (`src/`, `packages/`); the owner can also track more folders (CodeRepo.folders, per computer).
 * Worktrees of other repositories and submodules (they follow their parent) are not repositories of the project. The project file's `ignoreRepositories` leaves folders out.
 */
/** A record's version control: missing means git (as repos.ts vcsOf, kept here so this file loads on its own). */
export const vcsOf = (r: { vcs?: 'git' | 'none' } | undefined): 'git' | 'none' => r?.vcs ?? 'git'
const SKIP = new Set(['.git', 'node_modules'])
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const subdirs = (p: string): string[] => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !SKIP.has(e.name) && isDir(path.join(p, e.name))).map((e) => e.name).sort() } catch { return [] } }

/** What a folder's `.git` says it is: 'repo' (own history), 'worktree' (of another repository: never offered), 'submodule' (follows its parent), or undefined (no git here). */
export function gitKind(dir: string): 'repo' | 'worktree' | 'submodule' | undefined {
  const g = path.join(dir, '.git')
  try {
    const st = fs.lstatSync(g)
    if (st.isDirectory()) return 'repo'
    if (!st.isFile() || st.size > 4096) return undefined
    const target = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'))?.[1]?.trim() ?? ''
    return /[\\/]worktrees[\\/][^\\/]+$/.test(target) ? 'worktree' : /[\\/]modules[\\/]/.test(target) ? 'submodule' : 'repo'
  } catch { return undefined }
}

/** Submodule folders a `.gitmodules` declares, relative with `/`. A small reader of the `path = ...` lines. */
export function gitmodulesPaths(text: string): string[] {
  return [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gim)].map((m) => m[1]!.replace(/^"|"$/g, '').replace(/\/+$/, '')).filter(Boolean)
}
const submodulesOf = (root: string): Set<string> => { try { return new Set(gitmodulesPaths(fs.readFileSync(path.join(root, '.gitmodules'), 'utf8'))) } catch { return new Set() } }

/** Repositories inside `root` (not `root` itself): one level down, plus one deeper inside a folder that is not a repository. Sorted by relative path. */
export function discoverInside(root: string, ignore: string[] = []): { rel: string; path: string }[] {
  const skip = new Set(ignore), subs = submodulesOf(root), out: { rel: string; path: string }[] = []
  const take = (rel: string): boolean => {
    if (skip.has(rel) || subs.has(rel)) return true
    const abs = path.join(root, rel), k = gitKind(abs)
    if (k === 'repo') out.push({ rel, path: abs })
    return k !== undefined
  }
  for (const a of subdirs(root)) {
    if (a.startsWith('.') && gitKind(path.join(root, a)) === undefined) continue // dot folders are looked at only when they own a .git (.github)
    if (take(a)) continue
    if (a.startsWith('.')) continue
    for (const b of subdirs(path.join(root, a))) if (!b.startsWith('.')) take(`${a}/${b}`)
  }
  return out
}

/** Folders a `.code-workspace` file lists, absolute (relative paths are read from the file's folder). The file is JSON with comments and trailing commas. */
export function parseCodeWorkspace(text: string, fromDir: string): string[] {
  const clean = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, str: string | undefined) => str ?? '').replace(/,(\s*[}\]])/g, '$1')
  try {
    const l = (JSON.parse(clean) as { folders?: unknown } | null)?.folders
    return (Array.isArray(l) ? l : []).map((f) => (f as { path?: unknown } | null)?.path).filter((p): p is string => typeof p === 'string' && p.length > 0 && !p.includes('\0')).map((p) => path.resolve(fromDir, p))
  } catch { return [] }
}
const readSmall = (f: string): string => { try { const st = fs.statSync(f); return st.isFile() && st.size <= 256 * 1024 ? fs.readFileSync(f, 'utf8') : '' } catch { return '' } }

export interface ScanCandidate { name: string; path: string; source: 'code-workspace' | 'child' | 'folder' }
/**
 * What adding `target` could track. A `.code-workspace` file (or a folder holding one) gives the folders it lists; a repository is itself; a folder gives the repositories inside it.
 * The scanned folder itself and its parents are never candidates; folders that do not exist are dropped.
 */
export function scanFolder(target: string): ScanCandidate[] {
  const out: ScanCandidate[] = [], seen = new Set<string>()
  const add = (p: string, source: ScanCandidate['source']): void => { const r = real(p); if (!seen.has(r) && isDir(r)) { seen.add(r); out.push({ name: path.basename(r), path: r, source }) } }
  if (target.endsWith('.code-workspace')) { for (const f of parseCodeWorkspace(readSmall(target), path.dirname(target))) add(f, 'code-workspace'); return out }
  if (!isDir(target)) return out
  const here = real(target)
  const files = (() => { try { return fs.readdirSync(target).filter((n) => n.endsWith('.code-workspace')).sort() } catch { return [] } })()
  for (const f of files) { const l = parseCodeWorkspace(readSmall(path.join(target, f)), target); if (l.length) { for (const p of l) if (real(p) !== here && !here.startsWith(`${real(p)}${path.sep}`)) add(p, 'code-workspace'); break } }
  if (gitKind(target) === 'repo' && !out.length) { add(target, 'folder'); return out }
  for (const r of discoverInside(target)) add(r.path, 'child')
  return out
}

/** A repository with no commit yet cannot get a worktree. */
export const hasCommits = (p: string): Promise<boolean> => git(p, ['rev-parse', '-q', '--verify', 'HEAD']).then(() => true, () => false)

const segName = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^-+/, '').slice(0, 64) || 'repo'
/** The repositories of a project: its own (when a git folder), the ones inside it, and those of its tracked folders. Names are unique; the default selection is every usable repository when there are 8 or fewer, else none. */
export async function projectRepos(repo: Pick<CodeRepo, 'path' | 'vcs' | 'folders'>): Promise<CodeProjectRepos> {
  const ignore = readIgnoreRepositories(repo.path)
  const list: CodeProjectRepo[] = [], names = new Set<string>(), seen = new Set<string>()
  const put = async (name: string, p: string, inside: boolean, primary?: true, ignored?: true): Promise<void> => {
    const r = real(p)
    if (seen.has(r)) return
    seen.add(r)
    let n = name, i = 2
    while (names.has(n)) n = `${name}-${i++}`
    names.add(n)
    list.push({ name: n, path: p, inside, ...(primary ? { primary } : {}), ...(ignored ? { ignored } : {}), ...((await hasCommits(p)) ? {} : { empty: true as const }), selected: false })
  }
  if (vcsOf(repo) === 'git') await put(segName(path.basename(repo.path)), repo.path, true, true)
  for (const r of discoverInside(repo.path, ignore)) await put(r.rel, r.path, true)
  for (const folder of (repo.folders ?? []).slice(0, CODE_TRACKED_FOLDERS_MAX)) {
    if (!isDir(folder)) continue
    const k = gitKind(folder)
    if (k === 'repo') await put(segName(path.basename(folder)), folder, false)
    else if (k === undefined) for (const r of discoverInside(folder)) await put(segName(`${path.basename(folder)}-${r.rel.replace(/\//g, '-')}`), r.path, false)
  }
  const usable = list.filter((r) => !r.primary && !r.empty && !r.ignored)
  const all = usable.length <= CODE_TASK_REPOS_DEFAULT_MAX
  for (const r of list) r.selected = !r.primary && all && !r.empty && !r.ignored
  return { repos: list, folders: (repo.folders ?? []).slice(0, CODE_TRACKED_FOLDERS_MAX), max: CODE_TASK_REPOS_DEFAULT_MAX }
}

/** Does the project cover more than its own repository, so a worktree session could hold several? */
export const isMultiRepo = (p: CodeProjectRepos): boolean => p.repos.some((r) => !r.primary && !r.ignored)
