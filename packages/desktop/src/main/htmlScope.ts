import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, posix, sep } from 'node:path'
import { deniedPath } from '../../../daemon/src/deny'

// Where a file page may read from. Pure node (no Electron): tests load it directly. A page is untrusted, so every request is resolved against ONE root (the file's own folder) and refused unless the
// real path (symlinks followed) is still inside it, is a regular file, and is not on the daemon's deny list (Tabs' data folder, ~/.boathouse, keys, browser profiles, .env files).

/** The folder a file's page is served from, or null when the file may not be shown (denied, not a file, or a folder that is the whole disk or the whole home folder). */
export function scopeOf(file: string, denied: (real: string) => boolean = (p) => deniedPath(p), home = homedir()): { root: string; entry: string } | null {
  try {
    const real = realpathSync(file)
    if (!statSync(real).isFile() || denied(real)) return null
    const root = dirname(real)
    if (root === sep || root === realpathSync(home) || denied(root)) return null
    return { root, entry: real }
  } catch { return null }
}

/** Segments of a request path after decoding, or null for anything that tries to leave or hide: `..`, NUL, backslash, an encoded slash, a `.git` folder. */
export function segmentsOf(urlPath: string): string[] | null {
  let p: string
  try { p = decodeURIComponent(urlPath) } catch { return null }
  if (/[\0\\]/.test(p) || /%2f|%5c/i.test(urlPath)) return null
  const out: string[] = []
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..' || s.toLowerCase() === '.git') return null
    out.push(s)
  }
  return out
}

/** The real file a request path names inside `root` (already a realpath), or null. A folder answers with its index.html. */
export function resolveInRoot(root: string, urlPath: string, denied: (real: string) => boolean = (p) => deniedPath(p)): string | null {
  const segs = segmentsOf(urlPath)
  if (!segs) return null
  try {
    let real = realpathSync(join(root, ...segs))
    if (statSync(real).isDirectory()) real = realpathSync(join(real, 'index.html'))
    if (real !== root && !real.startsWith(root + sep)) return null // a symlink (or the name itself) leads out of the folder
    return statSync(real).isFile() && !denied(real) ? real : null
  } catch { return null }
}

/** A Library file addressed from the entry's folder (`dir`, '' for the top): the Library path it names, or null when it would climb out. Library paths are plain strings, never disk paths. */
export function libraryPath(dir: string, urlPath: string): string | null {
  const segs = segmentsOf(urlPath)
  return segs && segs.length ? posix.join(dir, ...segs) : null
}
