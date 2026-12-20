import path from 'node:path'
import type { CodeDiffFile } from '@boathouse/protocol'
import { HttpError } from '../../util.js'
import type { Rec } from './store.js'

/** Multi-repository diffs (T3 "repository picker beside the scope picker"): a session's own repository is the one named like its folder; the others are its task repositories. */
export interface DiffTarget { cwd: string; base?: string }

/** Where a diff reads for `?repo=<name>`: undefined means the session itself (no name, or its own repository). A name that is not one of the session's repositories is a 404. */
export function diffTarget(s: Pick<Rec, 'cwd' | 'taskRepos'>, name: string | undefined): DiffTarget | undefined {
  if (!name || name === path.basename(s.cwd)) return undefined
  const tr = s.taskRepos?.find((r) => r.name === name)
  if (!tr) throw new HttpError(404, 'No such repository')
  return { cwd: tr.cwd, base: tr.result?.baseSha ?? tr.ship?.baseSha ?? tr.result?.base ?? tr.ship?.base ?? tr.base }
}

/** Turn diffs are read from the session folder, which holds every repository's worktree: tag each file with the repository it sits in (longest folder prefix wins; the rest belong to the session's own). Untouched when the session has one repository. */
export function tagRepos(s: Pick<Rec, 'cwd' | 'taskRepos'>, files: CodeDiffFile[]): CodeDiffFile[] {
  const subs = (s.taskRepos ?? []).map((r) => ({ name: r.name, rel: path.relative(s.cwd, r.cwd).split(path.sep).join('/') })).filter((r) => r.rel && !r.rel.startsWith('..')).sort((a, b) => b.rel.length - a.rel.length)
  if (!subs.length) return files
  const own = path.basename(s.cwd)
  return files.map((f) => ({ ...f, repo: subs.find((r) => f.path.startsWith(`${r.rel}/`))?.name ?? own }))
}
