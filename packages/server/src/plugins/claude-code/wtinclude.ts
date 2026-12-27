import fs from 'node:fs'
import path from 'node:path'
import { git } from './git.js'

/**
 * `.worktreeinclude`: the ignored files (.env and the like) a new worktree gets from the project, listed by the owner in gitignore syntax at the project's root.
 * A file is copied only when it is both listed and ignored by git. Never overwrites, never follows a link, never writes outside the worktree; contents are never read into a log or note.
 */
export const INCLUDE_FILE = '.worktreeinclude'
const MAX_FILES = 500
/** Each listed file is checked against .gitignore by itself, so a list that matches the world is cut short. */
const MAX_LISTED = 2000
const MAX_BYTES = 100 * 1024 * 1024
export interface Copied { copied: string[]; skipped: number }

const inside = (root: string, p: string): boolean => p === root || p.startsWith(root + path.sep)

export async function copyIncluded(projectDir: string, worktree: string): Promise<Copied> {
  const out: Copied = { copied: [], skipped: 0 }
  try { if (!fs.lstatSync(path.join(projectDir, INCLUDE_FILE)).isFile()) return out } catch { return out }
  const root = fs.realpathSync(projectDir), wt = fs.realpathSync(worktree)
  if (root === wt) return out
  const listed = (await git(root, ['ls-files', '-o', '-i', `--exclude-from=${INCLUDE_FILE}`, '-z'])).split('\0').filter(Boolean)
  let bytes = 0
  out.skipped = Math.max(0, listed.length - MAX_LISTED)
  for (const rel of listed.slice(0, MAX_LISTED)) {
    const parts = rel.split('/')
    // a nested repository (trailing slash), git's own folder and Tabs's worktrees are never project files
    if (rel.endsWith('/') || parts.includes('.git') || parts.includes('..') || rel.startsWith('.claude/worktrees/')) continue
    if (out.copied.length >= MAX_FILES) { out.skipped++; continue }
    if (!(await git(root, ['check-ignore', '--no-index', '-q', '--', rel]).then(() => true, () => false))) continue
    try {
      const from = path.join(root, rel)
      const st = fs.lstatSync(from)
      if (!st.isFile() || !inside(root, fs.realpathSync(path.dirname(from))) || (bytes += st.size) > MAX_BYTES) { out.skipped++; continue }
      // each folder on the way is made or checked in turn, so a link in the worktree never redirects the write
      let dir = wt
      for (const part of parts.slice(0, -1)) {
        dir = path.join(dir, part)
        try { fs.mkdirSync(dir) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
        if (!fs.lstatSync(dir).isDirectory()) throw new Error('not a folder')
      }
      fs.copyFileSync(from, path.join(dir, parts.at(-1)!), fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      out.copied.push(rel)
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') out.skipped++ }
  }
  return out
}

/** The session note: names only. */
export const copiedLine = (r: Copied): string | undefined => r.copied.length || r.skipped
  ? `Copied ${r.copied.length} file${r.copied.length === 1 ? '' : 's'} listed in ${INCLUDE_FILE}${r.copied.length ? `: ${r.copied.slice(0, 8).join(', ')}${r.copied.length > 8 ? ', …' : ''}` : ''}${r.skipped ? `. ${r.skipped} skipped (a link, too large, or not copyable)` : ''}`
  : undefined
