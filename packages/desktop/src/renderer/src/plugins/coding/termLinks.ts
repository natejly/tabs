/** Links in terminal output (T3's terminal-ghostty links.ts): http(s) URLs and file paths with an optional location, found in one logical line of text. */
export interface TermHit { start: number; end: number; text: string; kind: 'url' | 'path'; /** Paths: as written, with `file://` and `~` kept. */ path?: string; line?: number; col?: number }

const URL_RE = /https?:\/\/[^\s<>"'`\\]+/g
// A name part may carry a shell-escaped space (`my\ file.ts`); the last part must end in an extension that starts with a letter, so versions like `1.2.3` never match.
const NAME = String.raw`(?:[\w@+%~-]|\\ |\.(?=[\w.~-]))+`
const FILE_RE = new RegExp(String.raw`((?:file://)?(?:~/|\.{1,2}/|/)?(?:${NAME}/)*${NAME}\.[A-Za-z][A-Za-z0-9]{0,7})(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s?(\d+))?\))?`, 'g')
const PY_RE = /File "([^"\n]+)", line (\d+)/g

const TRAIL = /[.,;:!?)\]}>]+$/

/** URLs and paths in `s`, in order, without overlaps. A bare word with an extension (`a.ts`) is a path only with a `:line` or `(line)` behind it or a `/` inside; a URL's own text is never also a path. */
export function findLinks(s: string): TermHit[] {
  const out: TermHit[] = []
  const taken = (a: number, b: number) => out.some((h) => a < h.end && b > h.start)
  for (const m of s.matchAll(URL_RE)) {
    const text = m[0].replace(TRAIL, '')
    if (text.length > 8) out.push({ start: m.index, end: m.index + text.length, text, kind: 'url' })
  }
  for (const m of s.matchAll(PY_RE)) {
    const at = m.index + m[0].indexOf('"') + 1
    if (!taken(at, at + m[1]!.length)) out.push({ start: at, end: at + m[1]!.length, text: m[1]!, kind: 'path', path: m[1]!, line: Number(m[2]) })
  }
  for (const m of s.matchAll(FILE_RE)) {
    const before = m.index > 0 ? s[m.index - 1]! : ' '
    if (/[\w@.-]/.test(before) && !m[1]!.startsWith('/') ) continue // the tail of a longer token
    const whole = m[0], path = m[1]!
    const located = m[2] !== undefined || m[4] !== undefined
    if (!located && !path.includes('/')) continue
    if (/^\d+(\.\d+)+$/.test(path) || taken(m.index, m.index + whole.length)) continue
    const line = Number(m[2] ?? m[4]) || undefined, col = Number(m[3] ?? m[5]) || undefined
    out.push({ start: m.index, end: m.index + whole.length, text: whole, kind: 'path', path, ...(line ? { line } : {}), ...(col ? { col } : {}) })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** An absolute file system path for a hit's path: `file://` stripped, `\ ` unescaped, `~` and relative parts resolved against home and cwd. */
export function absPath(p: string, cwd: string | undefined, home: string | undefined): string | null {
  let x = p.replace(/^file:\/\//, '').replace(/\\ /g, ' ')
  if (x.startsWith('~/')) return home ? `${home.replace(/\/$/, '')}/${x.slice(2)}` : null
  if (x.startsWith('/')) return x
  if (!cwd) return null
  const parts = `${cwd.replace(/\/$/, '')}/${x}`.split('/')
  const stack: string[] = []
  for (const seg of parts) { if (seg === '..') stack.pop(); else if (seg && seg !== '.') stack.push(seg) }
  x = `/${stack.join('/')}`
  return x
}
