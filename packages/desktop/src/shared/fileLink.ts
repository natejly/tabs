/** A reply link that names a file on this computer: `/abs/path`, `file:///abs/path`, with `#L12`, `#L12C3`, `#L12-L20` or `:12:3` for the place to land. Null for anything else (web links, relative paths). */
export function parseFileLink(href: string | undefined, cwd?: string): { path: string; line?: number; column?: number } | null {
  if (!href) return null
  let s = href
  if (s.startsWith('file://')) s = s.slice(7)
  else if (!s.startsWith('/') || s.startsWith('//')) {
    // A path relative to the session's folder (`src/a.ts#L3`, `./a.ts:4`): only where a folder is known, and only if it reads as a file, not a web address.
    if (!cwd || !cwd.startsWith('/') || !RELATIVE.test(href)) return null
    const r = parseFileLink(`/${href.replace(/^\.\//, '')}`)
    if (!r) return null
    const abs = joinNormal(cwd, r.path.slice(1))
    return abs ? { ...r, path: abs } : null
  }
  let line: number | undefined, column: number | undefined
  const hash = s.indexOf('#')
  if (hash >= 0) {
    const m = /^#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/.exec(s.slice(hash))
    if (m) { line = Number(m[1]); column = m[2] ? Number(m[2]) : undefined }
    s = s.slice(0, hash)
  }
  try { s = decodeURIComponent(s) } catch { return null }
  const c = /^(.+?):(\d+)(?::(\d+))?$/.exec(s)
  if (c && line === undefined) { s = c[1]!; line = Number(c[2]); column = c[3] ? Number(c[3]) : undefined }
  if (!s.startsWith('/') || s.length < 2) return null
  return { path: s, ...(line ? { line } : {}), ...(column ? { column } : {}) }
}

/** A relative reply link: no scheme, no `//`, and either a `/` in it or a short file extension that is not a web top-level domain. */
const RELATIVE = /^(?![a-z][a-z0-9+.-]*:\/\/|[a-z]+:(?!\d)|#|\/\/|www\.)(?:[^\s]*\/[^\s]*|[^\s/]+\.(?!(?:com|org|net|io|dev|ai|app|co|edu|gov)(?:[#:]|$))[A-Za-z0-9]{1,8}(?:[#:][^\s]*)?)$/
/** `cwd` + `rel` with `.` and `..` resolved; null when it climbs out of `cwd`. */
function joinNormal(cwd: string, rel: string): string | null {
  const out = cwd.split('/').filter(Boolean)
  const base = out.length
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') { if (out.length <= base) return null; out.pop() } else out.push(part)
  }
  return `/${out.join('/')}`
}
/** The path under `cwd` (no leading slash), or null when `abs` is outside it. */
export function relativeTo(abs: string, cwd: string | undefined): string | null {
  if (!cwd) return null
  const root = cwd.replace(/\/+$/, '')
  return abs === root ? '' : abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : null
}
