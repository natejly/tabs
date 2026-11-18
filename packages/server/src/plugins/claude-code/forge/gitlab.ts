import { apiRule, cliFor, createLine, errText, firstLine, host, isMissing, ref, REF, sub2 } from './cli.js'
import type { Forge, PrLookup, PrView, RuleResult } from './types.js'

/** The only glab invocations the server can make. `mr create` is never one of them: the worker runs that, and merge is never run from here. */
export const glab = cliFor('glab', [
  ['--version'], ['auth', 'status'], ['auth', 'status', '--hostname', host],
  ['mr', 'view', ref, '--output', 'json'],
], { NO_PROMPT: '1', GLAB_SEND_TELEMETRY: 'false' })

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

const NOT_FOUND = /no (open )?merge requests? found|merge request[^\n]*not found|merge_requests\/\d+[^\n]*404|could not find (any )?merge request/i

export const gitlab: Forge = {
  kind: 'gitlab', label: 'GitLab', cli: 'glab', noun: 'merge request',
  async problem(remote) {
    try { await glab(['--version']) } catch (e) { return isMissing(e) ? 'glab is not installed. Install it with: brew install glab' : 'glab could not be run' }
    const h = remote?.host
    try { await glab(h ? ['auth', 'status', '--hostname', h] : ['auth', 'status']) } catch { return `glab is not signed in${h ? ` to ${h}` : ''}. Sign in with: glab auth login${h ? ` --hostname ${h}` : ''}` }
  },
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
