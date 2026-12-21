import { copyFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'

const inside = (file: string, root: string): boolean => { const r = path.relative(root, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
/** Under a root, by lexical path and (when `real` is given) by where the file really is, so a link cannot reach out of the roots. Returns the path to use. */
const allowed = (file: unknown, roots: string[], real?: (f: string) => string | undefined): string | undefined => {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !roots.some((r) => inside(path.resolve(file), path.resolve(r)))) return undefined
  if (!real) return file
  const at = real(file)
  return at && roots.some((r) => { const rr = real(r); return !!rr && inside(at, rr) }) ? at : undefined
}
const MAX = 1024 * 1024

/** `a.txt` -> `a.txt`, then `a 2.txt`, `a 3.txt`: a download never overwrites. */
export function freeName(dir: string, name: string, taken: (p: string) => boolean = existsSync): string {
  const ext = path.extname(name), base = path.basename(name, ext)
  for (let i = 1; ; i++) { const p = path.join(dir, i === 1 ? name : `${base} ${i}${ext}`); if (!taken(p)) return p }
}

/** Copy a file the reply names into Downloads and show it in Finder. */
export function copyToDownloads(file: unknown, o: { roots: string[]; downloads: string; real?: (f: string) => string | undefined }): string | false {
  const at = allowed(file, o.roots, o.real)
  if (!at) return false
  try {
    if (!statSync(at).isFile()) return false
    const to = freeName(o.downloads, path.basename(file as string))
    copyFileSync(at, to)
    execFile('/usr/bin/open', ['-R', to], () => {})
    return to
  } catch { return false }
}

/** A text file for the read-only panel: under the allowed roots, no larger than 1 MB read, and no NUL bytes (a binary is refused). */
export function readTextFileCapped(file: unknown, o: { roots: string[]; real?: (f: string) => string | undefined }): { text: string; truncated: boolean } | false {
  const at = allowed(file, o.roots, o.real)
  if (!at) return false
  try {
    const st = statSync(at)
    if (!st.isFile()) return false
    const buf = readFileSync(at).subarray(0, MAX)
    if (buf.includes(0)) return false
    return { text: buf.toString('utf8'), truncated: st.size > MAX }
  } catch { return false }
}
