import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const OUTSIDE = 'Path is outside the allowed local-exec root'

const inside = (root: string, p: string) => {
  const r = relative(root, p)
  return r === '' || (r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r))
}

/**
 * Resolve `p` (relative to root, or absolute) to a real path inside `root`.
 * Rejects lexical `..` escapes and symlinks (incl. dangling ones) resolving outside.
 * The target may not exist yet (upload): the nearest existing ancestor is realpath'd.
 * ponytail: check-then-use race with a concurrent symlink swap; openat-style fd walking would close it.
 */
export async function resolveScoped(root: string, p: string): Promise<string> {
  const realRoot = await realpath(root)
  let abs = resolve(realRoot, p)
  // absolute path spelled via a symlinked root (e.g. /tmp/x on macOS): rebase onto the real root
  if (!inside(realRoot, abs) && inside(resolve(root), abs)) abs = join(realRoot, relative(resolve(root), abs))
  if (!inside(realRoot, abs)) throw new Error(OUTSIDE)
  let cur = abs
  const tail: string[] = []
  for (;;) {
    try {
      const real = join(await realpath(cur), ...tail.reverse())
      if (!inside(realRoot, real)) throw new Error(OUTSIDE)
      return real
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e
      // exists but realpath failed => dangling symlink: can't prove where it points, refuse
      if (await lstat(cur).then(() => true, () => false)) throw new Error(OUTSIDE)
      const up = dirname(cur)
      if (up === cur) throw new Error(OUTSIDE)
      tail.push(cur.slice(up.length + 1))
      cur = up
    }
  }
}
