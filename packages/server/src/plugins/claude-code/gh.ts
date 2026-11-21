import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/** Test seam, like git.ts: the real `gh` is a fake script on PATH in tests. */
export const env = { execFile: promisify(execFile) as (file: string, args: string[], o: { cwd?: string; timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string | Buffer }> }

export class GhRefused extends Error {}
const FIELDS = 'url,number,state,isDraft,headRefName,statusCheckRollup'
type Pat = string | ((a: string) => boolean)
/** The only gh invocations the server can make. `pr create` is never one of them: the worker runs that. */
const SHAPES: Pat[][] = [
  ['--version'], ['auth', 'status'],
  ['pr', 'view', (a) => /^(?!-)[\w./:@-]{1,300}$/.test(a), '--json', FIELDS],
]
const allowed = (a: string[]): boolean => SHAPES.some((p) => p.length === a.length && p.every((x, i) => (typeof x === 'string' ? x === a[i] : x(a[i]!))))

export async function gh(args: string[], cwd?: string, timeout = 15_000): Promise<string> {
  if (!allowed(args)) throw new GhRefused(`gh ${args.join(' ')} is not allowed`.slice(0, 200))
  return String((await env.execFile('gh', args, { ...(cwd ? { cwd } : {}), timeout, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })).stdout)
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
