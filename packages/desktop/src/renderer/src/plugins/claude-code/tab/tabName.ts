/** A coding session's tab name: short and meaningful. The session's own title when it is a real one, else "repo · branch", else "New session". The full title belongs in the tooltip. */
export interface SessionNameInfo { title?: string; cwd?: string; branch?: string; /** The repo's label when known; otherwise it comes from the folder. */ repo?: string; scratch?: boolean }

const MAX = 24
const PLACEHOLDER = /^(coding( sessions?)?|new session|resumed session|session|untitled|new chat)$/i
const RAW_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{12,}|[a-z]{1,5}[_-][0-9a-f]{8,})$/i
const DEFAULT_BRANCH = /^(main|master|develop|dev|trunk|head)$/i
const STOP = new Set(['a', 'an', 'the', 'with', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'and', 'or', 'from', 'into', 'that', 'this', 'is', 'as'])
const hashy = (s: string): boolean => /^(?=.*\d)[0-9a-f]{4,10}$/i.test(s) // a worktree or branch tail such as 3f9a1c

/** Whole words up to MAX characters; trailing filler words drop ("survey map app with a" gives "survey map app"). */
function cut(words: string[]): { text: string; cut: boolean } {
  let out: string[] = []
  for (const w of words) { if ([...out, w].join(' ').length > MAX) break; out.push(w) }
  const was = out.length < words.length
  while (was && out.length > 1 && STOP.has(out[out.length - 1]!.toLowerCase())) out = out.slice(0, -1)
  if (!out.length) return { text: words[0]!.slice(0, MAX), cut: true }
  return { text: out.join(' '), cut: was }
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** "survey-map-app-with-a-long-name" gives "Survey map app". */
function humanize(slug: string): string {
  const parts = slug.split(/[-_]+/).filter(Boolean)
  while (parts.length > 1 && hashy(parts[parts.length - 1]!)) parts.pop()
  return cap(cut(parts.map((p) => p.toLowerCase())).text)
}

/** The title as a name, or undefined when it says nothing (placeholder, raw id). */
function fromTitle(raw: string | undefined): string | undefined {
  const t = (raw ?? '').replace(/\s+/g, ' ').replace(/(\.{2,}|…)$/, '').trim()
  if (!t || PLACEHOLDER.test(t) || RAW_ID.test(t) || t.startsWith('term:')) return undefined
  if (!/\s/.test(t) && /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+$/.test(t)) return humanize(t) // a slug, not a sentence
  const c = cut(t.split(' '))
  return c.cut ? `${c.text}…` : c.text
}

/** The repo's folder name from a session folder; a worktree gives its repo, never the worktree's own hashed name. */
export function repoFromCwd(cwd: string | undefined): string | undefined {
  const parts = (cwd ?? '').split('/').filter(Boolean)
  const i = parts.findIndex((p, k) => p === '.claude' && parts[k + 1] === 'worktrees')
  const name = i > 0 ? parts[i - 1] : parts.length > 2 && /-[0-9a-f]{10}$/.test(parts[parts.length - 2]!) ? parts[parts.length - 2]!.replace(/-[0-9a-f]{10}$/, '') : parts[parts.length - 1]
  return name && !hashy(name) && !RAW_ID.test(name) ? name : undefined
}

/** A branch without its random tail; undefined for the default branch. */
function branchLabel(b: string | undefined): string | undefined {
  const s = (b ?? '').trim().replace(/^refs\/heads\//, '')
  if (!s || DEFAULT_BRANCH.test(s)) return undefined
  const parts = s.split('-')
  while (parts.length > 1 && hashy(parts[parts.length - 1]!)) parts.pop()
  const out = parts.join('-')
  return out.length > MAX ? `${out.slice(0, MAX - 1)}…` : out
}

export function sessionTabName(i: SessionNameInfo): string {
  const t = fromTitle(i.title)
  if (t) return t
  if (i.scratch) return 'New session'
  const repo = (i.repo?.trim() || repoFromCwd(i.cwd))?.slice(0, 20)
  if (!repo) return 'New session'
  const branch = branchLabel(i.branch)
  return branch ? `${repo} · ${branch}` : repo
}

/** Tooltip: the full title (or the name when there is none). */
export const sessionTabTip = (i: SessionNameInfo): string => i.title?.trim() && !PLACEHOLDER.test(i.title.trim()) ? i.title.trim() : sessionTabName(i)
