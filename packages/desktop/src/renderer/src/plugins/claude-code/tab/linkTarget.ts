import { parseFileLink, relativeTo } from '../../../../../shared/fileLink'

/** What a link in worker text may do: open a web page, or show a file or folder of the session. Everything else stays text. */
export type LinkTarget = { kind: 'web'; url: string } | { kind: 'file'; rel: string; line?: number }

export function linkTarget(href: string | undefined, cwd: string | undefined): LinkTarget | null {
  if (!href) return null
  if (/^https?:\/\//i.test(href)) {
    try { return { kind: 'web', url: new URL(href).href } } catch { return null }
  }
  const f = cwd ? parseFileLink(href, cwd) : null
  if (!f) return null
  // `..` in an absolute link must not read as "inside the folder"
  if (f.path.split('/').includes('..')) return null
  const rel = relativeTo(f.path.replace(/\/+$/, ''), cwd)
  return rel === null ? null : { kind: 'file', rel, ...(f.line ? { line: f.line } : {}) }
}
