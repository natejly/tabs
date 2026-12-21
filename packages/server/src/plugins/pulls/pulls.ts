// Pull requests page (T3 git-review-37..45, 57): read and act through gh, GitHub only; owner presses only.
import type { Ctx } from '../../ctx.js'
import { projectMergeMethod } from '../claude-code/projectdefaults.js'
import { removeAgentCredits } from './credits.js'
import { config } from '../claude-code/store.js'
import { checksOf } from '../claude-code/gh.js'
import { glabList } from './glab.js'
import { azureLists, forgejoLists } from './hosts.js'
import { HttpError } from '../../util.js'
import { headOf } from './review.js'
import { DETAIL_FIELDS, getConfig, MERGE_MSG_Q, PR_URL, PREVIEW_FIELDS, Q, run, SEARCH_Q } from './ghrun.js'

export { PR_URL }
export type Action = 'merge' | 'auto-merge' | 'disable-auto' | 'ready' | 'draft' | 'close' | 'reopen' | 'update-branch' | 'revert' | 'dequeue' | 'delete-branch' | 'maintainer-edits' | 'approve-workflows'
export type Method = 'merge' | 'squash' | 'rebase'
export type Checks = ReturnType<typeof checksOf>
export interface PrRow {
  url: string; number: number; title: string; repo: string; author: string; draft: boolean; state: 'open' | 'merged' | 'closed'
  updatedAt: string; createdAt: string; labels: string[]; decision: string; checks: Checks; additions: number; deletions: number; reviewers: string[]; mergeable: string
  /** Set on a merge request from another host: listed, opened in the browser, not acted on here. */
  host?: 'gitlab' | 'azure' | 'forgejo'
}
export interface TimelineItem { at: string; who: string; kind: 'commit' | 'review' | 'comment'; text: string; id?: string; url?: string; bot?: boolean; minimized?: boolean; dismissed?: boolean; stale?: boolean; reactions: { content: string; count: number; mine: boolean }[] }
export interface Breakdown { code: number; tests: number; mocks: number; generated: number; docs: number }
export interface PrDetail extends PrRow {
  id: string; body: string; base: string; head: string; sha: string; autoMerge: boolean; mergeState: string; cross: boolean; maintainerEdits: boolean
  commits: { sha: string; subject: string }[]; reactions: TimelineItem['reactions']; checkRuns: { name: string; state: string; url: string }[]; timeline: TimelineItem[]; breakdown: Breakdown
}
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- gh JSON, read defensively below
const s = (x: unknown, n = 4000): string => (typeof x === 'string' ? x.slice(0, n) : '')
const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const arr = (x: unknown): J[] => (Array.isArray(x) ? x : [])
const login = (a: J | undefined): string => s(a?.login, 80)
const stateOf = (x: unknown): PrRow['state'] => { const v = s(x, 10).toUpperCase(); return v === 'MERGED' ? 'merged' : v === 'CLOSED' ? 'closed' : 'open' }
const ROLLUP: Record<string, Checks> = { SUCCESS: 'passed', FAILURE: 'failed', ERROR: 'failed', PENDING: 'pending', EXPECTED: 'pending' }

/** One node of the GraphQL search, or one `gh pr view` result (which has no repository block: the url names it). */
export function rowOf(j: J): PrRow | undefined {
  if (typeof j.url !== 'string' || typeof j.number !== 'number' || !PR_URL.test(j.url)) return undefined
  const rollup = j.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state
  const labels = arr(j.labels?.nodes ?? j.labels).map((l) => s(l?.name, 60)).filter(Boolean)
  const reviewers = arr(j.reviewRequests?.nodes ?? j.reviewRequests).map((r) => s(r.requestedReviewer?.login ?? r.requestedReviewer?.name ?? r.login ?? r.name, 80)).filter(Boolean)
  return {
    url: j.url, number: j.number, title: s(j.title, 300), repo: s(j.repository?.nameWithOwner ?? j.url.split('/').slice(3, 5).join('/'), 200), author: login(j.author), draft: !!j.isDraft, state: stateOf(j.state),
    updatedAt: s(j.updatedAt, 40), createdAt: s(j.createdAt, 40), labels, decision: s(j.reviewDecision, 30).toLowerCase().replace(/_/g, ' '),
    checks: rollup ? (ROLLUP[String(rollup)] ?? 'pending') : j.statusCheckRollup ? checksOf(j.statusCheckRollup) : 'none', additions: n(j.additions), deletions: n(j.deletions), reviewers, mergeable: s(j.mergeable, 20).toLowerCase(),
  }
}

const TESTS = /(^|\/)(__tests__|tests?|spec|e2e)\/|\.(test|spec)\.[jt]sx?$|_test\.(go|py)$|test_[\w]+\.py$/
const MOCKS = /(^|\/)(__mocks__|mocks?|fixtures?|__fixtures__|testdata)\/|\.mock\.[jt]sx?$/
const GENERATED = /(^|\/)(dist|build|generated|__generated__|vendor|node_modules)\/|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|bun\.lockb?|go\.sum)$|\.(min\.js|min\.css|snap|map|pb\.go|lock)$/
const DOCS = /(^|\/)docs?\/|\.(md|mdx|txt|rst)$|(^|\/)(LICENSE|CHANGELOG|README)/i
/** Which kind a changed path is, by name only: the first match in generated, mocks, tests, docs order, else code. */
export function kindOf(path: string): keyof Breakdown { return GENERATED.test(path) ? 'generated' : MOCKS.test(path) ? 'mocks' : TESTS.test(path) ? 'tests' : DOCS.test(path) ? 'docs' : 'code' }
export function breakdownOf(files: J[]): Breakdown {
  const b: Breakdown = { code: 0, tests: 0, mocks: 0, generated: 0, docs: 0 }
  for (const f of files) b[kindOf(s(f.path, 500))] += n(f.additions) + n(f.deletions)
  return b
}

const BOT = /(\[bot\]|-bot|^github-actions|^dependabot|^renovate|^copilot)/i
const reactions = (g: unknown): TimelineItem['reactions'] => arr(g).map((r) => ({ content: s(r.content, 20), count: n(r.users?.totalCount), mine: !!r.viewerHasReacted })).filter((r) => r.count > 0 || r.mine)
/** Commits, reviews and comments in one list, oldest first; a review is stale when its commit is not the head. */
export function timelineOf(j: J): TimelineItem[] {
  const head = s(j.headRefOid, 64)
  const who = (a: J | undefined): { who: string; bot: boolean } => { const w = login(a); return { who: w, bot: !!a?.is_bot || BOT.test(w) } }
  const t: TimelineItem[] = [
    ...arr(j.commits).map((c) => ({ at: s(c.committedDate ?? c.authoredDate, 40), who: s(c.authors?.[0]?.login ?? c.authors?.[0]?.name, 80), kind: 'commit' as const, text: s(c.messageHeadline, 200), reactions: [] })),
    ...arr(j.reviews).map((r) => ({ at: s(r.submittedAt, 40), ...who(r.author), kind: 'review' as const, id: s(r.id, 120), text: `${s(r.state, 30).toLowerCase().replace(/_/g, ' ')}${r.body ? `: ${s(r.body, 2000)}` : ''}`, dismissed: s(r.state, 20) === 'DISMISSED', stale: !!head && !!r.commit?.oid && r.commit.oid !== head, reactions: reactions(r.reactionGroups) })),
    ...arr(j.comments).map((c) => ({ at: s(c.createdAt, 40), ...who(c.author), kind: 'comment' as const, id: s(c.id, 120), url: PR_URL.test(s(c.url, 400).replace(/#.*/, '')) ? s(c.url, 400) : undefined, text: s(c.body, 8000), minimized: !!c.isMinimized, reactions: reactions(c.reactionGroups) })),
  ]
  return t.filter((x) => x.at).sort((a, b) => a.at.localeCompare(b.at))
}

export function detailOf(j: J): PrDetail | undefined {
  const row = rowOf(j)
  if (!row) return undefined
  const runs = arr(j.statusCheckRollup).map((c) => ({ name: s(c.name ?? c.context, 120), state: s(c.conclusion || c.state || c.status, 30).toLowerCase(), url: s(c.detailsUrl ?? c.targetUrl, 400) }))
  return { ...row, id: s(j.id, 120), body: s(j.body, 60_000), base: s(j.baseRefName, 200), head: s(j.headRefName, 200), sha: s(j.headRefOid, 64), autoMerge: !!j.autoMergeRequest, mergeState: s(j.mergeStateStatus, 30).toLowerCase(), cross: !!j.isCrossRepository, maintainerEdits: !!j.maintainerCanModify, commits: arr(j.commits).map((c) => ({ sha: s(c.oid, 64), subject: s(c.messageHeadline, 200) })).filter((c) => /^[0-9a-f]{7,64}$/.test(c.sha)), reactions: reactions(j.reactionGroups), checkRuns: runs, timeline: timelineOf(j), breakdown: breakdownOf(arr(j.files)) }
}

export type StateFilter = 'open' | 'closed' | 'merged' | 'all'
export interface PrLists { me: string; review: PrRow[]; authored: PrRow[]; others: PrRow[] }
export async function listPrs(ctx: Ctx, state: StateFilter = 'open'): Promise<PrLists> {
  const st = state === 'all' ? '' : ` is:${state}`
  const one = async (who: string): Promise<{ me: string; rows: PrRow[] }> => {
    const j = JSON.parse(await run(ctx, ['api', 'graphql', '-f', `query=${SEARCH_Q}`, '-f', `q=is:pr${st} archived:false ${who} sort:updated-desc`])) as J
    return { me: login(j.data?.viewer), rows: arr(j.data?.search?.nodes).map(rowOf).filter((x): x is PrRow => !!x) }
  }
  const [r, a, o, gr, ga, go, az, fj] = await Promise.all([one('review-requested:@me'), one('author:@me'), one('involves:@me'), glabList('review', state), glabList('authored', state), glabList('others', state), azureLists(ctx, state), forgejoLists(ctx, state)])
  const seen = new Set([...r.rows, ...a.rows].map((x) => x.url))
  return { me: r.me || a.me || o.me, review: [...r.rows, ...gr, ...az.review, ...fj.review], authored: [...a.rows, ...ga, ...az.authored, ...fj.authored], others: [...o.rows.filter((x) => !seen.has(x.url)), ...go.filter((x) => !new Set([...gr, ...ga].map((y) => y.url)).has(x.url)), ...az.others, ...fj.others] }
}
export const viewPr = async (ctx: Ctx, url: string): Promise<PrDetail | undefined> => detailOf(JSON.parse(await run(ctx, ['pr', 'view', url, '--json', DETAIL_FIELDS])))
export const previewPr = async (ctx: Ctx, url: string): Promise<PrRow | undefined> => rowOf(JSON.parse(await run(ctx, ['pr', 'view', url, '--json', PREVIEW_FIELDS])))

export interface ActIn { url: string; action: Action; method?: Method; deleteBranch?: boolean; comment?: string; rebase?: boolean; id?: string; branch?: string; sha?: string; on?: boolean }
const repoOf = (url: string): string => url.split('/').slice(3, 5).join('/')
/** The gh calls of one owner-pressed action. Merge always names its method (the repo's own override, else the default setting). */
export function actionCalls(a: ActIn, defMethod: Method, body?: string, head?: string): string[][] {
  // A merge is pinned to the head the owner read (`a.sha`): GitHub refuses it when new commits landed since. With the cleaned message it is the head that message was built from, which `act` has already checked against `a.sha`.
  const msg = body !== undefined && head ? ['--body', body, '--match-head-commit', head] : a.sha ? ['--match-head-commit', a.sha] : []
  const m = `--${a.method ?? defMethod}`
  switch (a.action) {
    case 'merge': return [['pr', 'merge', a.url, m, ...msg, ...(a.deleteBranch ? ['--delete-branch'] : [])]]
    case 'auto-merge': return [['pr', 'merge', a.url, '--auto', m, ...msg, ...(a.deleteBranch ? ['--delete-branch'] : [])]]
    case 'disable-auto': return [['pr', 'merge', a.url, '--disable-auto']]
    case 'draft': return [['pr', 'ready', a.url, '--undo']]
    case 'ready': return [['pr', 'ready', a.url]]
    case 'update-branch': return [['pr', 'update-branch', a.url, ...(a.rebase ? ['--rebase'] : [])]]
    case 'close': case 'reopen': return [['pr', a.action, a.url, ...(a.comment?.trim() ? ['--comment', a.comment] : [])]]
    case 'revert': return [['api', 'graphql', '-f', `query=${Q.revert}`, '-f', `id=${a.id}`]]
    case 'dequeue': return [['api', 'graphql', '-f', `query=${Q.dequeue}`, '-f', `id=${a.id}`]]
    case 'delete-branch': return [['api', '-X', 'DELETE', `repos/${repoOf(a.url)}/git/refs/heads/${a.branch}`]]
    case 'maintainer-edits': return [['api', '-X', 'PATCH', `repos/${repoOf(a.url)}/pulls/${a.url.split('/').pop()}`, '-F', `maintainer_can_modify=${a.on !== false}`]]
    case 'approve-workflows': return []
  }
}
/** The reviewed head and the current one are the same commit (the reviewed one may be a short sha). */
export const sameHead = (reviewed: string | undefined, now: string): boolean => !!reviewed && !!now && (now === reviewed || (reviewed.length >= 7 && now.startsWith(reviewed)))
export async function act(ctx: Ctx, a: ActIn): Promise<string> {
  if ((a.action === 'merge' || a.action === 'auto-merge') && !a.sha) throw new HttpError(400, 'A merge needs the commit that was reviewed')
  const c = getConfig(ctx)
  const def = (await projectMergeMethod(ctx, repoOf(a.url))) ?? c.repoMethods[repoOf(a.url)] ?? c.mergeMethod // a project's own override wins
  if (a.action === 'approve-workflows') { // a fork's first workflow runs wait for an owner approval, for the head the owner looked at
    if (!sameHead(a.sha, await headOf(ctx, a.url))) throw new HttpError(409, 'New commits were pushed. Load them before approving the workflows.')
    const runs = JSON.parse(await run(ctx, ['api', `repos/${repoOf(a.url)}/actions/runs?head_sha=${a.sha}&status=action_required`])) as J
    const ids = arr(runs.workflow_runs).map((r) => n(r.id)).filter(Boolean)
    for (const id of ids) await run(ctx, ['api', '-X', 'POST', `repos/${repoOf(a.url)}/actions/runs/${id}/approve`], true, 60_000)
    return `${ids.length}`
  }
  let out = ''
  let body: string | undefined
  let head: string | undefined
  const method = a.method ?? def
  if ((a.action === 'merge' || a.action === 'auto-merge') && method !== 'rebase' && config(ctx).removeAgentCredits === true) { // the message GitHub would build for a merge or squash commit, without agent credits
    const [owner, name] = repoOf(a.url).split('/')
    const m = JSON.parse(await run(ctx, ['api', 'graphql', '-f', `query=${MERGE_MSG_Q}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${a.url.split('/').pop()}`, '-f', `method=${method.toUpperCase()}`])) as J
    const pr = (m.data?.repository?.pullRequest ?? {}) as J
    const raw = s(pr.viewerMergeBodyText, 60_000)
    const clean = removeAgentCredits(raw)
    if (!sameHead(a.sha, s(pr.headRefOid, 64))) throw new HttpError(409, 'New commits were pushed. Load them before merging.')
    if (pr.isMergeQueueEnabled !== true && clean !== raw && /^[0-9a-f]{7,64}$/.test(s(pr.headRefOid, 64))) { body = clean; head = s(pr.headRefOid, 64) } // a merge queue writes its own message; otherwise GitHub's own text stands unless something was removed
  }
  for (const call of actionCalls(a, def, body, head)) out += await run(ctx, call, true, 60_000)
  return out
}

export interface EditIn { url: string; title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; addReviewers?: string[]; removeReviewers?: string[] }
export async function edit(ctx: Ctx, e: EditIn): Promise<void> {
  const one = (f: string, v: string) => run(ctx, ['pr', 'edit', e.url, f, v], true, 60_000)
  if (e.title !== undefined) await one('--title', e.title)
  if (e.body !== undefined) await one('--body', e.body)
  for (const [f, vs] of [['--add-label', e.addLabels], ['--remove-label', e.removeLabels], ['--add-reviewer', e.addReviewers], ['--remove-reviewer', e.removeReviewers]] as const) for (const v of vs ?? []) await one(f, v)
}

export async function reactTo(ctx: Ctx, id: string, content: string, on: boolean): Promise<void> {
  await run(ctx, ['api', 'graphql', '-f', `query=${on ? Q.react : Q.unreact}`, '-f', `id=${id}`, '-f', `c=${content}`], true)
}
export const editComment = (ctx: Ctx, id: string, body: string): Promise<string> => run(ctx, ['api', 'graphql', '-f', `query=${Q.editComment}`, '-f', `id=${id}`, '-f', `body=${body}`], true)

/** Labels, people and teams a PR of this repo can take; a team list a token cannot read is just empty. */
export async function options(ctx: Ctx, repo: string): Promise<{ labels: { name: string; color: string }[]; people: string[]; teams: string[] }> {
  const [l, p, t] = await Promise.all([
    run(ctx, ['label', 'list', '-R', repo, '--json', 'name,color', '--limit', '100']).catch(() => '[]'),
    run(ctx, ['api', `repos/${repo}/assignees?per_page=100`]).catch(() => '[]'),
    run(ctx, ['api', `orgs/${repo.split('/')[0]}/teams?per_page=100`]).catch(() => '[]'),
  ])
  const parse = (x: string): J[] => { try { return arr(JSON.parse(x)) } catch { return [] } }
  return { labels: parse(l).map((x) => ({ name: s(x.name, 60), color: s(x.color, 8) })).filter((x) => x.name), people: parse(p).map((x) => login(x)).filter(Boolean), teams: parse(t).map((x) => `${repo.split('/')[0]}/${s(x.slug, 80)}`).filter((x) => !x.endsWith('/')) }
}

// PR artifacts tab (T3 git-review-56): the notes and HTML pages an agent attached to a revision. Markdown comes with the list; an HTML page is fetched on its own, up to 2 MB, and the page only runs it in a sandboxed frame after a press.
export interface PrArtifact { number: number; name: string; author: string | null; commitSha: string | null; markdown: string | null; htmlUpdatedAt?: string }
export interface PrArtifacts { items: PrArtifact[]; hasNextPage: boolean; html?: string }
const HTML_BYTES = 2 * 1024 * 1024
export function artifactsOf(raw: unknown, html?: number): PrArtifacts {
  const rows = arr(raw)
  const items = rows.map((r): PrArtifact => {
    const body = s(r.body, 10_000_000)
    return { number: n(r.number), name: s(r.name, 300), author: s(r.updated_by_actor?.login, 80) || null, commitSha: s(r.commit_oid, 64) || null, markdown: r.type === 'generic' && body.length <= 65_536 ? body : null, ...(r.type === 'embedded_html' && Buffer.byteLength(body) <= HTML_BYTES ? { htmlUpdatedAt: s(r.updated_at, 40) } : {}) }
  }).filter((i) => i.number > 0)
  const found = html === undefined ? undefined : rows.find((r) => n(r.number) === html && r.type === 'embedded_html')
  return { items, hasNextPage: false, ...(found && Buffer.byteLength(s(found.body, 10_000_000)) <= HTML_BYTES ? { html: s(found.body, 10_000_000) } : {}) }
}
export async function prArtifacts(ctx: Ctx, url: string, page: number, commit?: string, html?: number): Promise<PrArtifacts> {
  const out = JSON.parse(await run(ctx, ['api', `repos/${repoOf(url)}/pulls/${url.split('/').pop()}/artifacts?per_page=5&page=${page}${commit ? `&commit_oid=${commit}` : ''}`])) as unknown
  const r = artifactsOf(out, html)
  r.hasNextPage = Array.isArray(out) && out.length >= 5 // gh api prints the body only, so a full page is the sign of a next one
  return r
}
