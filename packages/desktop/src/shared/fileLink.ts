/** A reply link that names a file on this computer: `/abs/path`, `file:///abs/path`, with `#L12`, `#L12C3`, `#L12-L20` or `:12:3` for the place to land. Null for anything else (web links, relative paths). */
export function parseFileLink(href: string | undefined): { path: string; line?: number; column?: number } | null {
  if (!href) return null
  let s = href
  if (s.startsWith('file://')) s = s.slice(7)
  else if (!s.startsWith('/') || s.startsWith('//')) return null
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
