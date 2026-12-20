import crypto from 'node:crypto'
import { regexFilter } from '../../util.js'
import { meaningfulChange, normalize, diffText } from '../routines/watch.js'
import { LIMITS, sanitize, type Watch } from './store.js'

export interface Deps {
  /** git with a minimal env and no prompts. */
  git(args: string[]): Promise<string>
  /** gh with the owner's existing sign-in; only fixed read-only argument lists are ever passed. */
  gh(args: string[]): Promise<string>
  fetchText(url: string): Promise<string>
  /** New bytes of a file from `offset` (at most 256 KB), the size now, and whether the file shrank. */
  readLog(path: string, offset: number): Promise<{ size: number; text: string; end: number; reset: boolean }>
  /** A read-only command in the Bot's sandbox. */
  command(w: Watch): Promise<{ output: string; exitCode: number | null }>
  selfEmail: string
}
export interface PollResult { state: unknown; seen?: string[]; event?: { key: string; headline: string; text: string } }

const sha = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')
const isUrl = (s: string): boolean => /^https?:\/\//i.test(s)
const short = (h: string): string => h.slice(0, 8)
const cap = (lines: string[]): string => lines.slice(0, 12).join('\n').slice(0, LIMITS.textMax)

export const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
export const BRANCH = /^(?!-)[\w./-]{1,100}$/

/** The repo is the Bot's own, so its config must not run programs: git runs gpg.program for log when log.showSignature is set and a commit has a signature header. */
const SAFE_GIT = ['-c', 'log.showSignature=false', '-c', 'gpg.program=false', '-c', 'core.fsmonitor=false']
async function pollGit(w: Watch, d: Deps): Promise<PollResult> {
  const src = w.config.source!, branch = w.config.branch
  const out = await d.git(['ls-remote', '--heads', '--', src])
  const refs: Record<string, string> = {}
  for (const l of out.split('\n')) {
    const m = /^([0-9a-f]{40,64})\s+refs\/heads\/(\S+)$/.exec(l.trim())
    if (!m) continue
    if (branch && m[2] !== branch) continue
    if (m[2]!.startsWith('bot/')) continue // the Bot's own branches never wake it
    refs[m[2]!] = m[1]!
  }
  const prev = w.state as Record<string, string> | undefined
  if (!prev) return { state: refs }
  const lines: string[] = []
  const keys: string[] = []
  for (const [b, tip] of Object.entries(refs)) {
    if (prev[b] === tip) continue
    keys.push(`${b}@${tip}`)
    if (isUrl(src)) { lines.push(`${sanitize(b, 80)} moved to ${short(tip)}`); continue }
    let log = ''
    try { log = await d.git([...SAFE_GIT, '-C', src, 'log', '-n', '8', '--format=%H%x1f%ae%x1f%an%x1f%s', prev[b] ? `${prev[b]}..${tip}` : tip]) } catch { try { log = await d.git([...SAFE_GIT, '-C', src, 'log', '-n', '3', '--format=%H%x1f%ae%x1f%an%x1f%s', tip]) } catch { /* no details */ } }
    const commits = log.split('\n').filter(Boolean).map((l) => l.split('\x1f')).filter((c) => c[1] !== d.selfEmail) // a Bot's own commits are not news
    if (!commits.length && log) { keys.pop(); continue }
    if (!commits.length) lines.push(`${sanitize(b, 80)} moved to ${short(tip)}`)
    for (const c of commits) lines.push(`${sanitize(b, 80)}: ${short(c[0] ?? '')} ${sanitize(c[3], 120)} (${sanitize(c[2], 40)})`)
  }
  if (!keys.length) return { state: refs }
  return { state: refs, event: { key: sha(keys.join('|')), headline: `New commits in ${sanitize(src.split('/').slice(-2).join('/'), 60)}`, text: cap(lines) } }
}

async function pollGithub(w: Watch, d: Deps): Promise<PollResult> {
  const repo = w.config.repo!, what = w.config.what, branch = w.config.branch
  if (!REPO.test(repo) || (branch && !BRANCH.test(branch))) throw new Error('bad repo or branch')
  let args: string[]
  if (what === 'prs') args = ['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '30', '--json', 'number,title,updatedAt,author,headRefName']
  else if (what === 'issues') args = ['issue', 'list', '--repo', repo, '--state', 'open', '--limit', '30', '--json', 'number,title,updatedAt,author']
  else args = ['run', 'list', '--repo', repo, ...(branch ? ['--branch', branch] : []), '--limit', '15', '--json', 'databaseId,name,conclusion,status,headBranch,updatedAt']
  const rows = JSON.parse(await d.gh(args)) as Record<string, unknown>[]
  const items = rows.map((r) => {
    if (what === 'ci') {
      const done = r.status === 'completed'
      const bad = ['failure', 'timed_out', 'cancelled', 'startup_failure'].includes(String(r.conclusion))
      return { key: `run:${r.databaseId}:${r.conclusion}`, relevant: done, line: `CI ${bad ? 'failed' : String(r.conclusion)}: ${sanitize(r.name, 60)} on ${sanitize(r.headBranch, 60)}`, group: `${r.name}@${r.headBranch}`, bad }
    }
    const who = sanitize((r.author as { login?: string } | undefined)?.login, 40)
    return { key: `${what}:${r.number}:${r.updatedAt}`, relevant: true, line: `${what === 'prs' ? 'PR' : 'Issue'} #${r.number} ${sanitize(r.title, 120)} by ${who}${what === 'prs' ? ` (${sanitize(r.headRefName, 40)})` : ''}`, group: '', bad: false }
  })
  const keys = items.map((i) => i.key)
  if (!w.state) return { state: { n: 1 }, seen: keys }
  const seen = new Set(w.seen)
  const fresh = items.filter((i) => i.relevant && !seen.has(i.key))
  // CI: a failure is news; a success is only news when it follows a failure of the same workflow and branch.
  const news = what === 'ci' ? fresh.filter((i) => i.bad || w.seen.some((k) => k.startsWith('badgroup:') && k === `badgroup:${i.group}`)) : fresh
  const seenOut = [...keys, ...items.filter((i) => i.bad).map((i) => `badgroup:${i.group}`)]
  if (!news.length) return { state: { n: 1 }, seen: seenOut }
  return { state: { n: 1 }, seen: seenOut, event: { key: sha(news.map((n) => n.key).join('|')), headline: `${repo}: ${what === 'ci' ? 'CI' : what === 'prs' ? 'pull requests' : 'issues'}`, text: cap(news.map((n) => n.line)) } }
}

async function pollUrl(w: Watch, d: Deps): Promise<PollResult> {
  const text = normalize(await d.fetchText(w.config.url!)).slice(0, 200_000)
  const prev = w.state as { hash: string; text: string } | undefined
  const state = { hash: sha(text), text }
  if (!prev) return { state }
  if (prev.hash === state.hash) return { state: prev }
  const m = meaningfulChange(prev.text, text)
  if (!m.meaningful) return { state } // churn moves the baseline silently
  return { state, event: { key: state.hash, headline: `Page changed: ${sanitize(w.config.url, 100)}`, text: sanitize(diffText(m.added, m.removed), LIMITS.textMax) } }
}

async function pollLog(w: Watch, d: Deps): Promise<PollResult> {
  const prev = w.state as { offset: number } | undefined
  const r = await d.readLog(w.config.path!, prev?.offset ?? Number.MAX_SAFE_INTEGER)
  if (!prev) return { state: { offset: r.size } } // old content is not news
  if (r.reset && !r.text) return { state: { offset: r.size } }
  const lines = r.text.split('\n').filter(Boolean).map((l) => l.slice(0, 2000)).slice(-2000)
  const hits = w.config.pattern ? regexFilter(w.config.pattern, 'i', lines) : lines
  const state = { offset: r.end }
  if (!hits.length) return { state }
  return { state, event: { key: `log:${r.end}`, headline: `Log ${sanitize(w.config.path!.split('/').pop(), 60)}: ${hits.length} match${hits.length === 1 ? '' : 'es'}`, text: cap(hits.map((h) => sanitize(h, 300))) } }
}

async function pollCommand(w: Watch, d: Deps): Promise<PollResult> {
  const r = await d.command(w)
  const lines = r.output.split('\n').map((l) => l.trim()).filter(Boolean)
  const hits = w.config.pattern ? regexFilter(w.config.pattern, 'i', lines) : lines
  const hash = sha(hits.join('\n'))
  const prev = w.state as { hash: string } | undefined
  if (!prev) return { state: { hash } }
  if (prev.hash === hash) return { state: prev }
  if (w.config.pattern && !hits.length) return { state: { hash } } // the match went away
  return { state: { hash }, event: { key: hash, headline: `Command output changed: ${sanitize(w.config.command, 80)}`, text: cap(hits.map((h) => sanitize(h, 300))) } }
}

export async function poll(w: Watch, d: Deps): Promise<PollResult> {
  switch (w.kind) {
    case 'git': return pollGit(w, d)
    case 'github': return pollGithub(w, d)
    case 'url': return pollUrl(w, d)
    case 'log': return pollLog(w, d)
    case 'command': return pollCommand(w, d)
    default: return { state: w.state }
  }
}
