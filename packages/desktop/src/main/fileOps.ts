import { copyFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'

const inside = (file: string, root: string): boolean => { const r = path.relative(root, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
const allowed = (file: unknown, roots: string[]): file is string => typeof file === 'string' && path.isAbsolute(file) && roots.some((r) => inside(path.resolve(file), path.resolve(r)))
const MAX = 1024 * 1024

/** `a.txt` -> `a.txt`, then `a 2.txt`, `a 3.txt`: a download never overwrites. */
export function freeName(dir: string, name: string, taken: (p: string) => boolean = existsSync): string {
  const ext = path.extname(name), base = path.basename(name, ext)
  for (let i = 1; ; i++) { const p = path.join(dir, i === 1 ? name : `${base} ${i}${ext}`); if (!taken(p)) return p }
}

/** Copy a file the reply names into Downloads and show it in Finder. */
export function copyToDownloads(file: unknown, o: { roots: string[]; downloads: string }): string | false {
  if (!allowed(file, o.roots)) return false
  try {
    if (!statSync(file).isFile()) return false
    const to = freeName(o.downloads, path.basename(file))
    copyFileSync(file, to)
    execFile('/usr/bin/open', ['-R', to], () => {})
    return to
  } catch { return false }
}

/** A text file for the read-only panel: under the allowed roots, no larger than 1 MB read, and no NUL bytes (a binary is refused). */
export function readTextFileCapped(file: unknown, o: { roots: string[] }): { text: string; truncated: boolean } | false {
  if (!allowed(file, o.roots)) return false
  try {
    const st = statSync(file)
    if (!st.isFile()) return false
    const buf = readFileSync(file).subarray(0, MAX)
    if (buf.includes(0)) return false
    return { text: buf.toString('utf8'), truncated: st.size > MAX }
  } catch { return false }
}
