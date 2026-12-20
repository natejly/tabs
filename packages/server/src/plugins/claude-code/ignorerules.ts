/** `.ignore` files (ripgrep's, T3's second ignore file): gitignore syntax, last matching line wins, `!` re-includes. */
export interface IgnoreRule { re: RegExp; neg: boolean }

const esc = (c: string): string => c.replace(/[.+^${}()|\\]/g, '\\$&')

/** One gitignore glob as the regex source for a path relative to the file's folder. */
function glob(p: string): string {
  let o = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!
    if (c === '*') {
      if (p[i + 1] === '*') {
        const slashAfter = p[i + 2] === '/'
        o += slashAfter ? '(?:.*/)?' : '.*'
        i += slashAfter ? 2 : 1
      } else o += '[^/]*'
    } else if (c === '?') o += '[^/]'
    else if (c === '[') { const j = p.indexOf(']', i + 2); if (j > 0) { o += p.slice(i, j + 1).replace('[!', '[^'); i = j } else o += '\\[' }
    else if (c === '\\' && i + 1 < p.length) o += esc(p[++i]!)
    else o += esc(c)
  }
  return o
}

/** The rules of one `.ignore` file; `base` is its folder relative to the worktree ('' or 'a/b/'). */
export function parseIgnore(text: string, base = ''): IgnoreRule[] {
  const out: IgnoreRule[] = []
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/(?<!\\)\s+$/, '')
    if (!line || line.startsWith('#')) continue
    const neg = line.startsWith('!')
    if (neg) line = line.slice(1)
    if (line.startsWith('\\#') || line.startsWith('\\!')) line = line.slice(1)
    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.slice(0, -1)
    if (!line) continue
    const anchored = line.includes('/')
    if (line.startsWith('/')) line = line.slice(1)
    const head = esc(base) + (anchored ? '' : '(?:.*/)?')
    out.push({ neg, re: new RegExp(`^${head}${glob(line)}${dirOnly ? '/.*' : '(?:/.*)?'}$`) })
  }
  return out
}

/** true: a rule excludes it; false: a `!` rule re-includes it last; undefined: no rule names it. */
export function ignoredBy(rules: IgnoreRule[], rel: string): boolean | undefined {
  let r: boolean | undefined
  for (const x of rules) if (x.re.test(rel)) r = !x.neg
  return r
}
