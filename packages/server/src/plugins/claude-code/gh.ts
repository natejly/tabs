import { execFile, execFileSync } from 'node:child_process'
import { cliEnvFor } from '../sourcecontrol/tokens.js'
import { promisify } from 'node:util'

/** Test seam, like git.ts: the real `gh` is a fake script on PATH in tests. */
export const env = { execFile: promisify(execFile) as (file: string, args: string[], o: { cwd?: string; timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string | Buffer }> }

export class GhRefused extends Error {}
const FIELDS = 'url,number,state,isDraft,headRefName,statusCheckRollup'
export const WATCH_FIELDS = 'url,number,state,isDraft,headRefName,headRefOid,mergeable,reviewDecision,statusCheckRollup,comments,reviews,autoMergeRequest,title'
/** What `code_pr read` shows on top of the watch fields. */
export const READ_FIELDS = `${WATCH_FIELDS},body,labels,baseRefName,changedFiles`
/** Fixed GraphQL documents: gh api graphql is reachable only with exactly one of these, so the tool cannot be made to run another query or mutation. */
export const Q_THREADS = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:50){nodes{id isResolved isOutdated path line comments(first:6){nodes{author{login} body}}}}}}}'
export const Q_REPLY = 'mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}}'
export const Q_RESOLVE = 'mutation($thread:ID!){resolveReviewThread(input:{threadId:$thread}){thread{id isResolved}}}'
export const Q_UNRESOLVE = 'mutation($thread:ID!){unresolveReviewThread(input:{threadId:$thread}){thread{id isResolved}}}'
/** What a pull request checkout needs (prcheckout.ts). */
export const CHECKOUT_FIELDS = 'number,url,title,state,headRefName,headRefOid,isCrossRepository,headRepositoryOwner,headRepository'
export const RUN_FIELDS = 'databaseId,name,conclusion,status,headSha'
type Pat = string | ((a: string) => boolean)
const REF_OK = (a: string): boolean => /^(?!-)[\w./:@-]{1,300}$/.test(a)
const TEXT = (a: string): boolean => a.length > 0 && a.length <= 20_000
const LOGIN = (a: string): boolean => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(a)
const NODE = (a: string): boolean => /^[\w=-]{5,120}$/.test(a)
/** The only gh invocations the server can make. `pr create` is never one of them: the worker runs that. */
const SHAPES: Pat[][] = [
  ['--version'], ['auth', 'status'],
  ['pr', 'view', (a) => /^(?!-)[\w./:@-]{1,300}$/.test(a), '--json', FIELDS],
  // PR watching and the Bot's `code_pr` tool (prwatch.ts, prtools.ts). Writes are gated by the tool's own surface, never reachable from a worker's Bash.
  ['pr', 'view', (a) => /^(?!-)[\w./:@-]{1,300}$/.test(a), '--json', WATCH_FIELDS],
  ['pr', 'view', (a) => /^(?!-)[\w./:@-]{1,300}$/.test(a), '--json', CHECKOUT_FIELDS],
  ['pr', 'comment', (a) => /^(?!-)[\w./:@-]{1,300}$/.test(a), '--body', (a) => a.length > 0 && a.length <= 20_000],
  ['pr', 'review', (a) => /^(?!-)[\w./:@-]{1,300}$/.test(a), (a) => a === '--approve' || a === '--request-changes' || a === '--comment', '--body', (a) => a.length <= 20_000],
  ['run', 'list', '--branch', (a) => /^(?!-)[\w./@-]{1,300}$/.test(a), '--json', RUN_FIELDS, '--limit', '20'],
  ['run', 'view', (a) => /^\d{1,15}$/.test(a), '--log-failed'],
  ['run', 'rerun', (a) => /^\d{1,15}$/.test(a), '--failed'],
  // The rest of the Bot's `code_pr` tool (T3 git-review-52): read the body and diff, open and edit a pull request, review threads, line comments, merge. All gated by the tool's own surface.
  ['pr', 'view', REF_OK, '--json', READ_FIELDS],
  ['pr', 'diff', REF_OK],
  ...[[], ['--draft']].flatMap((d) => [[], ['--label']].map((l) => ['pr', 'create', '--base', REF_OK, '--head', REF_OK, '--title', TEXT, '--body', (a: string) => a.length <= 20_000, ...d, ...(l.length ? ['--label', (a: string) => /^[\w .:/-]{1,50}$/.test(a)] : [])] as Pat[])),
  ['pr', 'edit', REF_OK, '--title', TEXT], ['pr', 'edit', REF_OK, '--body', (a) => a.length <= 20_000], ['pr', 'edit', REF_OK, '--add-label', (a) => /^[\w .:/-]{1,50}$/.test(a)],
  ['pr', 'edit', REF_OK, '--remove-label', (a) => /^[\w .:/-]{1,50}$/.test(a)],
  ...['--squash', '--merge', '--rebase'].flatMap((m) => [[], ['--auto'], ['--delete-branch'], ['--auto', '--delete-branch']].map((x) => ['pr', 'merge', REF_OK, m, ...x] as Pat[])),
  ['api', 'graphql', '-f', (a) => a === `query=${Q_THREADS}`, '-f', (a) => /^owner=[\w.-]{1,100}$/.test(a), '-f', (a) => /^name=[\w.-]{1,100}$/.test(a), '-F', (a) => /^number=\d{1,9}$/.test(a)],
  ['api', 'graphql', '-f', (a) => a === `query=${Q_REPLY}`, '-f', (a) => a.startsWith('thread=') && NODE(a.slice(7)), '-f', (a) => a.startsWith('body=') && TEXT(a.slice(5))],
  ['api', 'graphql', '-f', (a) => a === `query=${Q_RESOLVE}` || a === `query=${Q_UNRESOLVE}`, '-f', (a) => a.startsWith('thread=') && NODE(a.slice(7))],
  ['api', (a) => /^repos\/[\w.-]{1,100}\/[\w.-]{1,100}\/pulls\/\d{1,9}\/comments$/.test(a), '-f', (a) => a.startsWith('body=') && TEXT(a.slice(5)), '-f', (a) => /^commit_id=[0-9a-f]{7,64}$/.test(a), '-f', (a) => /^path=(?!-)[^\0\n]{1,500}$/.test(a), '-F', (a) => /^line=\d{1,7}$/.test(a), '-f', (a) => a === 'side=RIGHT' || a === 'side=LEFT'],
  ['auth', 'token', '--user', LOGIN],
]
const allowed = (a: string[]): boolean => SHAPES.some((p) => p.length === a.length && p.every((x, i) => (typeof x === 'string' ? x === a[i] : x(a[i]!))))

const tokens = new Map<string, { t: string; at: number }>()
/** The token of one gh login, from `gh auth token --user` (git-review-60). Held in memory for five minutes, never written anywhere. */
export async function ghToken(login: string): Promise<string> {
  const hit = tokens.get(login)
  if (hit && Date.now() - hit.at < 300_000) return hit.t
  const t = (await gh(['auth', 'token', '--user', login], undefined, 15_000, null)).trim()
  if (!t) throw new Error(`gh has no token for ${login}`)
  tokens.set(login, { t, at: Date.now() })
  return t
}
/** The same token, synchronously, for the one place that cannot wait (a session spawning). Cache first; one 5 s `gh auth token` otherwise. */
export function ghTokenSync(login: string): string | undefined {
  if (!LOGIN(login)) return undefined
  const hit = tokens.get(login)
  if (hit && Date.now() - hit.at < 300_000) return hit.t
  try {
    const t = String(execFileSync('gh', ['auth', 'token', '--user', login], { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })).trim()
    if (t) tokens.set(login, { t, at: Date.now() })
    return t || undefined
  } catch { return undefined }
}
/** `login`: act as that gh account (its token rides GH_TOKEN for this one call); undefined = the active login; null = never look one up. */
export async function gh(args: string[], cwd?: string, timeout = 15_000, login?: string | null): Promise<string> {
  if (!allowed(args)) throw new GhRefused(`gh ${args.join(' ')} is not allowed`.slice(0, 200))
  const token = login ? await ghToken(login) : undefined
  const saved = login === null || token ? {} : await cliEnvFor('github') // a token saved in Settings (owner's switch on); the chosen login wins over it
  return String((await env.execFile('gh', args, { ...(cwd ? { cwd } : {}), timeout, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', ...saved, ...(token ? { GH_TOKEN: token } : {}) } })).stdout)
}

/** The gh logins that are signed in (GitHub.com): `gh auth status` prints "account NAME" lines. */
export async function ghAccounts(): Promise<string[]> {
  try {
    const out = await gh(['auth', 'status'], undefined, 15_000, null).catch((e) => `${String((e as { stdout?: unknown }).stdout ?? '')}${String((e as { stderr?: unknown }).stderr ?? '')}`)
    return [...new Set([...out.matchAll(/account ([A-Za-z0-9][A-Za-z0-9-]{0,38})/g)].map((m) => m[1]!))]
  } catch { return [] }
}

/** Why a PR cannot be opened from here, or undefined when gh is installed and signed in. */
export async function ghProblem(): Promise<string | undefined> {
  try { await gh(['--version']) } catch (e) { return (e as { code?: unknown }).code === 'ENOENT' ? 'gh is not installed' : 'gh could not be run' }
  try { await gh(['auth', 'status']) } catch { return 'gh is not signed in' }
}

export interface PrView { url: string; number: number; state: 'open' | 'merged' | 'closed'; draft: boolean; head?: string; checks: 'pending' | 'passed' | 'failed' | 'none' | 'unknown' }
const BAD = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])
const GOOD = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
/** statusCheckRollup items are CheckRuns (status/conclusion) or commit statuses (state). */
export function checksOf(rollup: unknown): PrView['checks'] {
  const items = (Array.isArray(rollup) ? rollup : []) as { status?: string; conclusion?: string; state?: string }[]
  if (!items.length) return 'none'
  const v = items.map((i) => String(i.conclusion || i.state || '').toUpperCase())
  if (v.some((x) => BAD.has(x))) return 'failed'
  return v.every((x) => GOOD.has(x)) ? 'passed' : 'pending'
}

export type PrLookup = { ok: true; pr: PrView } | { ok: false; missing: boolean; why: string }
/** `gh pr view <url|number|branch>`: a missing PR is a fact; anything else (network, auth) is "could not be checked". */
export async function viewPr(ref: string, cwd?: string): Promise<PrLookup> {
  try {
    const j = JSON.parse(await gh(['pr', 'view', ref, '--json', FIELDS], cwd)) as { url?: string; number?: number; state?: string; isDraft?: boolean; headRefName?: string; statusCheckRollup?: unknown }
    if (typeof j.url !== 'string' || typeof j.number !== 'number') return { ok: false, missing: false, why: 'gh returned something unexpected' }
    return { ok: true, pr: { url: j.url, number: j.number, state: String(j.state).toUpperCase() === 'MERGED' ? 'merged' : String(j.state).toUpperCase() === 'CLOSED' ? 'closed' : 'open', draft: !!j.isDraft, head: j.headRefName, checks: checksOf(j.statusCheckRollup) } }
  } catch (e) {
    const x = e as { code?: unknown; stderr?: unknown; message?: string }
    const err = String(x.stderr ?? x.message ?? '')
    if (x.code === 'ENOENT') return { ok: false, missing: false, why: 'gh is not installed' }
    if (/no pull requests? found|could not resolve to a pullrequest|not find any pull request|no open pull requests/i.test(err)) return { ok: false, missing: true, why: 'not found' }
    return { ok: false, missing: false, why: err.split('\n')[0]!.slice(0, 160) || 'gh failed' }
  }
}
