import fs from 'node:fs'
import path from 'node:path'

/**
 * A repository's `t3.json` project file, read from the owner's checkout when it has no `.tabs/project.json`, or for the fields ours lacks.
 * Its scripts become project actions under the same approval rule. `worktreeLayout` is not read: its commands expect variables that are not set here.
 */
export const ROOT_PROJECT_FILE = 't3.json'
const MAX_FILE = 64 * 1024

export interface RootProjectFile {
  scripts: Record<string, unknown>[]
  iconPath?: string
  /** Only the isolating choice is taken: a repository cannot move work into the owner's own checkout. */
  workspace?: 'new'
  submodules?: 'recursive' | 'top' | 'skip'
  sparsePatternsPath?: string
  ignoreRepositories?: unknown
}

const SUBMODULES = { recursive: 'recursive', 'top-level': 'top', none: 'skip' } as const

const readOwn = (file: string): string | undefined => {
  try { const st = fs.lstatSync(file); return st.isFile() && st.size <= MAX_FILE ? fs.readFileSync(file, 'utf8') : undefined } catch { return undefined }
}

export function readRootProjectFile(repoPath: string): RootProjectFile {
  let raw: Record<string, unknown>
  try { raw = JSON.parse(readOwn(path.join(repoPath, ROOT_PROJECT_FILE)) ?? '{}') as Record<string, unknown> } catch { return { scripts: [] } }
  if (!raw || typeof raw !== 'object') return { scripts: [] }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 512 ? v.trim() : undefined)
  const sub = SUBMODULES[raw.worktreeSubmodules as keyof typeof SUBMODULES]
  const ids = new Set<string>()
  const scripts = (Array.isArray(raw.scripts) ? raw.scripts : []).slice(0, 50).filter((s): s is Record<string, unknown> => !!s && typeof s === 'object').map((s) => {
    const slug = String(s.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'script'
    let id = slug
    for (let n = 2; ids.has(id); n++) id = `${slug}-${n}`
    ids.add(id)
    return { ...s, id }
  })
  return {
    scripts,
    ...(str(raw.iconPath) ? { iconPath: str(raw.iconPath) } : {}),
    ...(raw.defaultThreadEnvMode === 'worktree' ? { workspace: 'new' as const } : {}),
    ...(sub ? { submodules: sub } : {}),
    ...(str(raw.worktreeSparsePatternsPath) ? { sparsePatternsPath: str(raw.worktreeSparsePatternsPath) } : {}),
    ignoreRepositories: raw.ignoreRepositories,
  }
}

/** Sparse checkout here is cone mode (whole folders). A pattern file of plain folder lines maps onto it; anything else (globs, `!`) returns undefined and the checkout stays full. */
export function rootSparseFolders(repoPath: string): { folders: string[] } | { unusable: string } | undefined {
  const rel = readRootProjectFile(repoPath).sparsePatternsPath
  if (!rel) return undefined
  const file = path.resolve(repoPath, rel)
  let text: string | undefined
  try { text = fs.realpathSync(file).startsWith(fs.realpathSync(repoPath) + path.sep) ? readOwn(file) : undefined } catch { /* missing */ }
  if (text === undefined) return { unusable: rel }
  const folders = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/^\/+|\/+$/g, ''))
  const ok = folders.length > 0 && folders.length <= 50 && folders.every((f) => /^(?!-)[\w@+=. -]+(\/[\w@+=. -]+)*$/.test(f) && !f.split('/').includes('..') && fs.statSync(path.join(repoPath, f), { throwIfNoEntry: false })?.isDirectory())
  return ok ? { folders } : { unusable: rel }
}
