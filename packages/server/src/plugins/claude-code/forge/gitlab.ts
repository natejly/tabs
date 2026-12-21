import { cliEnvFor } from '../../sourcecontrol/tokens.js'
import { apiRule, cliFor, type Pat, createLine, errText, firstLine, host, isMissing, ref, REF, sub2 } from './cli.js'
import { GITLAB_API, glabReview } from './gitlabapi.js'
import type { Forge, PrLookup, PrView, RuleResult } from './types.js'

/** The only glab invocations the server can make. `mr create` is never one of them: the worker runs that, and merge is never run from here. */
export const glab = cliFor('glab', [
  ['--version'], ['auth', 'status'], ['auth', 'status', '--hostname', host],
  ['mr', 'view', ref, '--output', 'json'], ['mr', 'list', '--output', 'json', '--per-page', '40'],
  ['mr', 'note', ref, '--message', (a) => a.length > 0 && a.length <= 20_000],
  ...[[], ['--squash'], ['--remove-source-branch'], ['--squash', '--remove-source-branch']].flatMap((x) => [[], ['--auto-merge']].map((y) => ['mr', 'merge', ref, '--yes', ...x, ...y] as Pat[])),
  ['mr', 'approve', ref],
  ['mr', 'update', ref, '--title', (a) => a.length > 0 && a.length <= 1000], ['mr', 'update', ref, '--description', (a) => a.length <= 20_000],
  ['ci', 'get', '--branch', ref, '--output', 'json', '--with-job-details'],
  ['ci', 'trace', (a) => /^\d{1,15}$/.test(a), '--branch', ref],
  ['ci', 'retry', (a) => /^\d{1,15}$/.test(a), '--branch', ref],
  ...GITLAB_API,
], { NO_PROMPT: '1', GLAB_SEND_TELEMETRY: 'false' }, () => cliEnvFor('gitlab'))

const PIPE_BAD = new Set(['failed', 'canceled', 'cancelled'])
const PIPE_GOOD = new Set(['success', 'skipped'])
/** GitLab's pipeline status of the head commit (head_pipeline, or the older `pipeline`). */
export function pipelineChecks(p: unknown): PrView['checks'] {
  const s = String((p as { status?: unknown } | null | undefined)?.status ?? '').toLowerCase()
  if (!s) return 'none'
  return PIPE_BAD.has(s) ? 'failed' : PIPE_GOOD.has(s) ? 'passed' : 'pending'
}

/** A claimed or stored reference as the argument glab gets: a number or branch; a URL is reduced to its number after checking it is on this repo's host, so no URL ever reaches argv. */
export function glabRef(ref0: string, remote?: { host: string }): string | undefined {
  if (!/^https?:\/\//i.test(ref0)) return REF.test(ref0) ? ref0 : undefined
  try {
    const u = new URL(ref0)
    if (!remote || u.hostname.toLowerCase() !== remote.host) return undefined // no known origin host, no trusting the link's
    return /\/-\/merge_requests\/(\d{1,9})(?:\/|$)/.exec(u.pathname)?.[1]
  } catch { return undefined }
}

interface GlMr { web_url?: string; iid?: number; state?: string; draft?: boolean; work_in_progress?: boolean; source_branch?: string; head_pipeline?: unknown; pipeline?: unknown; has_conflicts?: boolean; detailed_merge_status?: string; user_notes_count?: number; approved_by?: unknown[]; title?: string; description?: string; sha?: string }
interface GlJob { id?: number; name?: string; status?: string }
const failedJobs = async (r: string, cwd?: string): Promise<GlJob[]> => {
  const j = JSON.parse(await glab(['ci', 'get', '--branch', r, '--output', 'json', '--with-job-details'], cwd, 30_000)) as { jobs?: GlJob[] }
  return (j.jobs ?? []).filter((x) => typeof x.id === 'number' && String(x.status).toLowerCase() === 'failed')
}
const need = (ref0: string, remote?: { host: string }): string => glabRef(ref0, remote) ?? (() => { throw new Error('that is not a merge request link on this repo\'s host') })()
const NOT_FOUND = /no (open )?merge requests? found|merge request[^\n]*not found|merge_requests\/\d+[^\n]*404|could not find (any )?merge request/i

/** The merge request number the API paths need: a number or link gives it directly, a branch is looked up. */
const iidOf = async (ref0: string, cwd?: string, remote?: { host: string }): Promise<string> => {
  const r = need(ref0, remote)
  if (/^\d{1,9}$/.test(r)) return r
  const m = await gitlab.view(ref0, cwd, remote as never)
  if (!m.ok) throw new Error(m.why)
  return String(m.pr.number)
}

export const gitlab: Forge = {
  kind: 'gitlab', label: 'GitLab', cli: 'glab', noun: 'merge request',
  async problem(remote) {
    try { await glab(['--version']) } catch (e) { return isMissing(e) ? 'glab is not installed. Install it with: brew install glab' : 'glab could not be run' }
    const h = remote?.host
    try { await glab(h ? ['auth', 'status', '--hostname', h] : ['auth', 'status']) } catch { return `glab is not signed in${h ? ` to ${h}` : ''}. Sign in with: glab auth login${h ? ` --hostname ${h}` : ''}` }
  },
  async list(cwd) { const j = JSON.parse(await glab(['mr', 'list', '--output', 'json', '--per-page', '40'], cwd)) as { iid?: number; title?: string }[]; return (Array.isArray(j) ? j : []).flatMap((x) => (typeof x.iid === 'number' ? [{ number: x.iid, title: String(x.title ?? '') }] : [])) },
  async view(ref0, cwd, remote): Promise<PrLookup> {
    const r = glabRef(ref0, remote)
    if (!r) return { ok: false, missing: false, why: 'that is not a merge request link on this repo\'s host' }
    try {
      const j = JSON.parse(await glab(['mr', 'view', r, '--output', 'json'], cwd)) as { web_url?: string; iid?: number; state?: string; draft?: boolean; work_in_progress?: boolean; source_branch?: string; head_pipeline?: unknown; pipeline?: unknown }
      if (typeof j.web_url !== 'string' || typeof j.iid !== 'number') return { ok: false, missing: false, why: 'glab returned something unexpected' }
      const st = String(j.state).toLowerCase()
      return { ok: true, pr: { url: j.web_url, number: j.iid, state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open', draft: !!(j.draft || j.work_in_progress), head: j.source_branch, checks: pipelineChecks(j.head_pipeline ?? j.pipeline) } }
    } catch (e) {
      if (isMissing(e)) return { ok: false, missing: false, why: 'glab is not installed' }
      const err = errText(e)
      if (NOT_FOUND.test(err)) return { ok: false, missing: true, why: 'not found' }
      return { ok: false, missing: false, why: firstLine(err, 'glab failed') }
    }
  },
  async read(ref0, cwd, remote) {
    const r = glabRef(ref0, remote)
    if (!r) return { ok: false, why: 'that is not a merge request link on this repo\'s host' }
    try {
      const j = JSON.parse(await glab(['mr', 'view', r, '--output', 'json'], cwd, 30_000)) as GlMr
      if (typeof j.web_url !== 'string' || typeof j.iid !== 'number') return { ok: false, why: 'glab returned something unexpected' }
      const st = String(j.state).toLowerCase()
      const view: PrView = { url: j.web_url, number: j.iid, state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open', draft: !!(j.draft || j.work_in_progress), ...(j.sha ? { head: j.sha } : {}), checks: pipelineChecks(j.head_pipeline ?? j.pipeline) }
      const reviews = Array.isArray(j.approved_by) ? j.approved_by.length : 0
      return { ok: true, read: { view, ...(j.title ? { title: j.title } : {}), conflict: j.has_conflicts === true || j.detailed_merge_status === 'conflict', comments: Number(j.user_notes_count) || 0, reviews, ...(reviews ? { decision: 'APPROVED' } : {}), lines: j.description ? [String(j.description).slice(0, 2000)] : [] } }
    } catch (e) { return { ok: false, why: isMissing(e) ? 'glab is not installed' : firstLine(errText(e), 'glab failed') } }
  },
  async comment(ref0, body, cwd, remote) {
    const r = glabRef(ref0, remote)
    if (!r) throw new Error('that is not a merge request link on this repo\'s host')
    await glab(['mr', 'note', r, '--message', body], cwd, 30_000)
  },
  review: glabReview(glab, iidOf),
  act: {
    async merge(ref0, o, cwd, remote) { const r = need(ref0, remote); await glab(['mr', 'merge', r, '--yes', ...(o.method === 'squash' ? ['--squash'] : []), ...(o.deleteBranch ? ['--remove-source-branch'] : []), ...(o.auto ? ['--auto-merge'] : [])], cwd, 60_000) },
    async review(ref0, verdict, cwd, remote) { if (verdict !== 'approve') throw new Error('GitLab has no request-changes verdict; comment instead'); await glab(['mr', 'approve', need(ref0, remote)], cwd, 30_000) },
    async update(ref0, o, cwd, remote) { const r = need(ref0, remote); if (o.title) await glab(['mr', 'update', r, '--title', o.title], cwd, 30_000); if (o.body !== undefined) await glab(['mr', 'update', r, '--description', o.body], cwd, 30_000) },
  },
  ci: {
    async logs(ref0, n, cwd, remote) {
      const r = glabRef(ref0, remote)
      if (!r) throw new Error('that is not a merge request link on this repo\'s host')
      const m = await gitlab.view(ref0, cwd, remote)
      const branch = m.ok ? m.pr.head : undefined
      if (!branch || !REF.test(branch)) throw new Error('the merge request has no source branch to look pipelines up by')
      const jobs = await failedJobs(branch, cwd)
      if (!jobs.length) return 'No failed jobs.'
      const out: string[] = []
      for (const j of jobs.slice(0, 3)) out.push(`--- ${j.name} (job ${j.id}) ---`, (await glab(['ci', 'trace', String(j.id), '--branch', branch], cwd, 60_000).catch(() => '(the log could not be read)')).trimEnd().split('\n').slice(-n).join('\n'))
      return out.join('\n')
    },
    async rerun(ref0, cwd, remote) {
      const m = await gitlab.view(ref0, cwd, remote)
      const branch = m.ok ? m.pr.head : undefined
      if (!branch || !REF.test(branch)) throw new Error('the merge request has no source branch to look pipelines up by')
      const jobs = await failedJobs(branch, cwd)
      for (const j of jobs) await glab(['ci', 'retry', String(j.id), '--branch', branch], cwd, 30_000)
      return jobs.length ? `Retrying ${jobs.map((j) => j.name).join(', ')}.` : 'No failed jobs.'
    },
  },
  claim: /https:\/\/[a-z0-9.-]+(?::\d+)?\/[\w.-]+(?:\/[\w.-]+)+\/-\/merge_requests\/\d+/gi,
  create: { cmd: ['glab', 'mr', 'create'], flags: { '--target-branch': 'base', '--source-branch': 'head', '--title': 'text', '--description': 'text', '--draft': 'bool', '--yes': 'bool' } },
  contract: (base, branch) => `\`${createLine(['glab', 'mr', 'create'], [['--target-branch', base], ['--source-branch', branch], ['--title', "'<short title>'"], ['--description', "'<summary>'"], ['--yes', '']]).trim()}\``,
  rule: glabRule,
}

/** Same classes as ghRule, stricter where the CLI has more admin surface. Reads allow; merge, approve, account, secrets, runners, releases and any `repo` change ask (outward); creating is gray (it runs unasked only through the owner's start approval). */
function glabRule(a: string[]): RuleResult | undefined {
  const ask = (why: string): RuleResult => ({ r: 'ask', why, out: true })
  const [grp, act, odd] = sub2(a)
  if (!grp) return ask('glab with a flag before the subcommand')
  if (grp === 'api') return apiRule('glab', a.slice(1))
  if (odd) return ask('glab with an unknown flag before the subcommand')
  if (grp === 'mr' && ['view', 'list', 'diff'].includes(act ?? '')) return { r: 'allow', why: `glab mr ${act}` }
  if (grp === 'ci' && ['status', 'view', 'list', 'get'].includes(act ?? '')) return { r: 'allow', why: `glab ci ${act}` }
  if (grp === 'issue' && ['view', 'list'].includes(act ?? '')) return { r: 'allow', why: `glab issue ${act}` }
  if (grp === 'repo') return ['view', 'list'].includes(act ?? '') ? { r: 'allow', why: `glab repo ${act}` } : ask(`glab repo ${act ?? ''} changes the repository`.trim())
  if (['auth', 'release', 'variable', 'token', 'ssh-key', 'gpg-key', 'config', 'alias', 'deploy-key', 'cluster', 'securefile', 'runner', 'runner-controller', 'stack', 'incident', 'user', 'duo', 'mcp'].includes(grp) || (grp === 'mr' && ['merge', 'accept', 'approve', 'revoke'].includes(act ?? ''))) return ask(`glab ${grp} ${act ?? ''} is outward-facing`.trim())
  return { r: 'gray', why: `glab ${grp} ${act ?? ''}`.trim() }
}
