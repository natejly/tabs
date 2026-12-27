import type { TriggerDef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { flag, flagged, unflag } from '../routines/failures.js'
import { BRANCH, REPO } from './poll.js'
import { LIMITS, sanitize, watchesOf } from './store.js'

const PR = 'github.pull_request', ISSUE = 'github.issue', CI = 'github.ci'
export const TICK_MS = 60_000
const HOUR = 3_600_000
const EVERY_MS = LIMITS.minMs.github
export const MAX_PER_RUN = 10
/** Tries before the owner hears that a repository which used to read fine no longer does. */
const QUIET_FAILURES = 3

export const githubTriggers: TriggerDef[] = [
  { event: PR, label: 'GitHub pull request', description: 'A pull request is opened in a GitHub repository', keyLabel: 'When it', keyDefault: 'opened', keyOptions: [{ value: 'opened', label: 'Is opened' }, { value: 'pushed', label: 'Is opened or gets new commits' }] },
  { event: ISSUE, label: 'New GitHub issue', description: 'An issue is opened in a GitHub repository' },
  { event: CI, label: 'GitHub CI run', description: 'A CI run fails in a GitHub repository', keyLabel: 'When it', keyDefault: 'failed', keyOptions: [{ value: 'failed', label: 'Fails' }, { value: 'recovered', label: 'Fails, or passes again after failing' }] },
]
const EVENTS = githubTriggers.map((t) => t.event)

interface Key { mode: string; repo: string; branch?: string }
/** `opened@owner/name`; the part before the @ may be left out, and CI takes a branch: `failed@owner/name:main`. */
function parseKey(event: string, key = ''): Key | undefined {
  const m = /^([a-z]*)@([^:]+)(?::(.+))?$/.exec(key)
  const def = githubTriggers.find((t) => t.event === event)
  if (!m || !def || !REPO.test(m[2]!)) return undefined
  const mode = m[1] || (def.keyDefault ?? '')
  if (mode && !def.keyOptions?.some((o) => o.value === mode)) return undefined
  if (m[3] !== undefined && (event !== CI || !BRANCH.test(m[3]))) return undefined
  return { mode, repo: m[2]!, ...(m[3] ? { branch: m[3] } : {}) }
}
const WORDS: Record<string, string> = { opened: 'Pull request opened in', pushed: 'Pull request opened or pushed to in', '': 'Issue opened in', failed: 'CI fails in', recovered: 'CI fails or passes again in' }

export function githubInfo(ctx: Ctx, t: { event: string; key?: string }, o: { agentId: string; by?: 'bot' }): { words?: string; problem?: string } {
  if (!EVENTS.includes(t.event)) return {}
  const k = parseKey(t.event, t.key)
  if (!k) return { problem: `The key names the repository, for example "@owner/name"${t.event === CI ? ' or "@owner/name:branch"' : ''}.` }
  const words = `${WORDS[k.mode]} ${k.repo}${k.branch ? ` (${k.branch})` : ''}`
  // GitHub is read with the owner's sign-in, so a Bot needs the same yes a watch does.
  const allowed = o.by !== 'bot' || watchesOf(ctx).list(o.agentId).some((w) => w.kind === 'github' && w.paused !== 'approval' && w.config.repo?.toLowerCase() === k.repo.toLowerCase())
  return { words, ...(allowed ? {} : { problem: `The owner has not let this Bot read ${k.repo} on GitHub. It takes a github watch on it (watch_create asks the owner), or a routine the owner adds.` }) }
}

type Row = Record<string, unknown>
/** Where one routine is in its repository's list. */
interface Place {
  id: string; agentId: string; event: string; key: string; nextAt: number; failures: number
  /** Unset until the first look, which only notes what is already there. */
  at?: { since: number; /** Highest pull request or issue number. */ top?: number; /** Pull request number -> newest commit. */ heads?: Record<string, string>; /** CI runs before the first look. */ floor?: number; runs?: string[]; /** Workflow and branch pairs whose last run failed. */ bad?: string[] }
}
export const places = (ctx: Ctx) => ctx.store<Place>('github_places')

/** `gh run list` does not say when a run is for a pull request from a fork, whose branch is often called main too. */
const RUNS = '[.workflow_runs[] | {databaseId: .id, attempt: .run_attempt, workflowName: .name, displayTitle: .display_title, conclusion, status, headBranch: .head_branch, createdAt: .created_at, url: .html_url, event} + (if .head_repository.id == .repository.id then {} else {fork: (.head_repository.full_name // "a deleted fork")} end)]'

/** What to read. Closed ones count as opened too: many are merged within one poll. New commits come to open ones, also old ones, so those are a longer list of their own. */
export const listArgs = (event: string, k: Key): string[][] => {
  const prs = (state: string, limit: number) => ['pr', 'list', '--repo', k.repo, '--state', state, '--limit', String(limit), '--json', 'number,title,url,author,headRefName,headRefOid,baseRefName,isDraft,state,createdAt']
  if (event === PR) return [...(k.mode === 'pushed' ? [prs('open', 300)] : []), prs('all', 50)]
  if (event === ISSUE) return [['issue', 'list', '--repo', k.repo, '--state', 'all', '--limit', '50', '--json', 'number,title,url,author,state,createdAt']]
  return [['api', `repos/${k.repo}/actions/runs?per_page=100&exclude_pull_requests=true${k.branch ? `&branch=${encodeURIComponent(k.branch)}` : ''}`, '--jq', RUNS]]
}

const link = (u: unknown): { url?: string } => (typeof u === 'string' && /^https:\/\/\S+$/.test(u) ? { url: u.slice(0, 300) } : {})
const who = (r: Row): string => sanitize((r.author as { login?: string } | null | undefined)?.login, 40)
const BAD = ['failure', 'timed_out', 'startup_failure'] // not `cancelled`: a newer push cancels the run before it

/** What is new in a list since `at`, oldest first, and where that leaves us. Titles and branches are other people's text: one short line each. */
export function news(event: string, { mode, branch }: Pick<Key, 'mode' | 'branch'>, rows: Row[], at: Place['at'], now: number): { at: NonNullable<Place['at']>; events: Row[] } {
  if (event === CI) {
    const done = rows.filter((r) => r.status === 'completed' && !(branch && r.fork)).sort((a, b) => Number(a.databaseId) - Number(b.databaseId))
    const floor = at?.floor ?? Math.min(...rows.map((r) => Number(r.databaseId)), Number.MAX_SAFE_INTEGER)
    const bad = new Set(at?.bad), events: Row[] = []
    const keyOf = (r: Row) => `${r.databaseId}.${r.attempt ?? 1}` // a re-run is its own run
    for (const r of done) {
      if (at && (Number(r.databaseId) < floor || at.runs!.includes(keyOf(r)))) continue
      const what = `${r.workflowName}@${r.fork ? `${r.fork}:` : ''}${r.headBranch}`, failed = BAD.includes(String(r.conclusion))
      if (!failed && r.conclusion !== 'success') continue
      if (at && (failed || (mode === 'recovered' && bad.has(what)))) events.push({ what: failed ? 'CI failed' : 'CI passes again', workflow: sanitize(r.workflowName, 80), branch: sanitize(r.headBranch, 80), ...(r.fork ? { fork: sanitize(r.fork, 200) } : {}), startedBy: sanitize(r.event, 40), title: sanitize(r.displayTitle, 160), startedAt: sanitize(r.createdAt, 30), ...link(r.url) })
      if (failed) bad.add(what); else bad.delete(what)
    }
    // An empty list has no oldest run: everything that comes later is new.
    return { at: { since: at?.since ?? now, floor: floor === Number.MAX_SAFE_INTEGER ? 0 : floor, runs: [...new Set([...done.map(keyOf), ...(at?.runs ?? [])])].slice(0, 300), bad: [...bad].slice(-100) }, events }
  }
  rows = [...new Map(rows.map((r) => [Number(r.number), r])).values()] // two lists may both have it
  const top = Math.max(0, ...rows.map((r) => Number(r.number)))
  const heads = mode === 'pushed' ? { heads: Object.fromEntries(rows.map((r) => [String(r.number), String(r.headRefOid)])) } : {}
  if (!at) return { at: { since: now, top, ...heads }, events: [] }
  const events = [...rows].sort((a, b) => Number(a.number) - Number(b.number)).flatMap((r): Row[] => {
    // The number says it is new; the date tells it from an old one that was reopened (an hour of slack for a clock that is off).
    const opened = Number(r.number) > at.top! && !(Date.parse(String(r.createdAt)) < at.since - HOUR)
    const was = at.heads?.[String(r.number)]
    const pushed = mode === 'pushed' && was !== undefined && was !== String(r.headRefOid)
    if (!opened && !pushed) return []
    return [{ what: event === ISSUE ? 'Issue opened' : opened ? 'Pull request opened' : 'New commits on a pull request', number: Number(r.number), title: sanitize(r.title, 200), author: who(r), state: sanitize(r.state, 20).toLowerCase(), openedAt: sanitize(r.createdAt, 30), ...(event === PR ? { branch: sanitize(r.headRefName, 80), into: sanitize(r.baseRefName, 80), ...(r.isDraft ? { draft: true } : {}) } : {}), ...link(r.url) }]
  })
  return { at: { since: at.since, top: Math.max(at.top!, top), ...heads }, events }
}

/** One pass over the routines waiting on GitHub. A list several routines need is read once. */
export async function pollEvents(ctx: Ctx, gh: (args: string[]) => Promise<string>, signal?: AbortSignal, now = Date.now()): Promise<void> {
  const mine = ctx.triggers.forPlugin('watches')
  const waiting = EVENTS.flatMap((event) => mine.routines(event).map((r) => ({ r, event, key: r.trigger.key ?? '' })))
  for (const p of places(ctx).list()) if (!waiting.some((w) => w.r.id === p.id && w.event === p.event && w.key === p.key)) { // paused, gone or changed: start from now when it is back
    places(ctx).del(p.id)
    if (p.failures) unflag(ctx, p.id, 'unread') // "It keeps trying" is over
  }
  const reads = new Map<string, Promise<Row[]>>()
  const list = (args: string[]): Promise<Row[]> => {
    const id = args.join(' ')
    if (!reads.has(id)) reads.set(id, gh(args).then((out) => JSON.parse(out) as Row[]))
    return reads.get(id)!
  }
  for (const { r, event, key } of waiting) {
    const p = places(ctx).get(r.id) ?? { id: r.id, agentId: r.agentId, event, key, nextAt: 0, failures: 0 }
    if (p.nextAt > now && p.nextAt <= now + HOUR) continue // further off than an hour: the clock went back
    const k = parseKey(event, key)!
    let rows: Row[]
    try { rows = (await Promise.all(listArgs(event, k).map(list))).flat() } catch (e) {
      if (signal?.aborted) return
      const failures = p.failures + 1
      places(ctx).put({ ...p, failures, nextAt: now + Math.min(HOUR, EVERY_MS * 2 ** (failures - 1)) })
      // Asked each time: a "Run now" that works takes the card away, and nothing else says this cannot start by itself.
      if (failures >= (p.at ? QUIET_FAILURES : 1) && !flagged(ctx, r.id, 'unread')) flag(ctx, ctx.triggers.notifier, r, 'unread', `${k.repo} could not be read on GitHub`, `${sanitize(errMsg(e), 200)} It keeps trying.`)
      continue
    }
    if (signal?.aborted) return // Stop all
    unflag(ctx, r.id, 'unread')
    const found = news(event, k, rows, p.at, now)
    const more = found.events.length - MAX_PER_RUN
    const ok = !found.events.length || mine.start(r.id, { repo: k.repo, events: found.events.slice(0, MAX_PER_RUN), ...(more > 0 ? { note: `and ${more} more` } : {}) })
    // In the same step as the start. Refused: the place stays, so the same news is found again.
    places(ctx).put({ ...p, failures: 0, ...(ok ? { at: found.at } : {}), nextAt: ok ? now - (now % EVERY_MS) + EVERY_MS : now + 2 * TICK_MS }) // on the same five minutes for all, so one read serves them
  }
}
