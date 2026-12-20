import { azureApi, AZURE_API, azScope, type AzScope } from './azureapi.js'
import { cliFor, type Pat, createLine, errText, firstLine, isMissing, number, REF } from './cli.js'
import type { Forge, PrLookup, RuleResult } from './types.js'

const BRANCH = (a: string): boolean => /^refs\/heads\/(?!-)[\w./-]{1,300}$/.test(a)
/** The only az invocations the server can make: read-only, and `repos pr create` is the worker's. Scope (organization, project, repository) is never an argument; `--detect true` takes it from the git remote of the folder. */
export const az = cliFor('az', [
  ['version', '--output', 'json'], ['account', 'show', '--output', 'none', '--only-show-errors'], ['extension', 'show', '--name', 'azure-devops', '--output', 'none', '--only-show-errors'],
  ...[[], ['--squash', 'true'], ['--delete-source-branch', 'true'], ['--squash', 'true', '--delete-source-branch', 'true']].map((x) => ['repos', 'pr', 'update', '--id', number, '--status', 'completed', ...x, '--detect', 'true', '--output', 'json', '--only-show-errors'] as Pat[]),
  ['repos', 'pr', 'update', '--id', number, '--title', (a) => a.length > 0 && a.length <= 400 && !a.startsWith('@') && !a.startsWith('-'), '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['repos', 'pr', 'update', '--id', number, '--description', (a) => a.length <= 4000 && !a.startsWith('@') && !a.startsWith('-'), '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['repos', 'pr', 'set-vote', '--id', number, '--vote', (a) => a === 'approve' || a === 'wait-for-author', '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['repos', 'pr', 'list', '--status', 'active', '--top', '40', '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['repos', 'pr', 'show', '--id', number, '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['repos', 'pr', 'list', '--source-branch', BRANCH, '--status', 'all', '--top', '5', '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['repos', 'pr', 'list', '--status', (a) => ['active', 'abandoned', 'completed', 'all'].includes(a), '--top', '50', '--detect', 'true', '--output', 'json', '--only-show-errors'],
  ['account', 'show', '--output', 'json', '--only-show-errors'],
  ...AZURE_API,
], { AZURE_CORE_NO_COLOR: 'true', AZURE_CORE_COLLECT_TELEMETRY: 'false', AZURE_EXTENSION_USE_DYNAMIC_INSTALL: 'no' })

interface AzPr { pullRequestId?: number; status?: string; isDraft?: boolean; sourceRefName?: string; repository?: { webUrl?: string }; mergeStatus?: string; title?: string; description?: string; reviewers?: { vote?: number }[]; lastMergeSourceCommit?: { commitId?: string } }
const toView = (j: AzPr): PrLookup => {
  if (typeof j.pullRequestId !== 'number' || typeof j.repository?.webUrl !== 'string') return { ok: false, missing: false, why: 'az returned something unexpected' }
  const st = String(j.status).toLowerCase()
  // ponytail: policy/build checks are not read (az repos pr policy list is a second call); checks show as none until measured against a real org.
  return { ok: true, pr: { url: `${j.repository.webUrl}/pullrequest/${j.pullRequestId}`, number: j.pullRequestId, state: st === 'completed' ? 'merged' : st === 'abandoned' ? 'closed' : 'open', draft: !!j.isDraft, head: j.sourceRefName?.replace(/^refs\/heads\//, ''), checks: 'unknown' } }
}

const AZ_HOST = /^(dev\.azure\.com|[a-z0-9-]+\.visualstudio\.com)$/i
/** A URL is reduced to its pull request id (host checked: dev.azure.com, *.visualstudio.com, or this remote's own host); a branch is looked up by its source ref. */
export function azRef(ref0: string, remote?: { host: string }): { id: string } | { branch: string } | undefined {
  if (/^\d{1,9}$/.test(ref0)) return { id: ref0 }
  if (!/^https?:\/\//i.test(ref0)) return REF.test(ref0) ? { branch: ref0.replace(/^refs\/heads\//, '') } : undefined
  try {
    const u = new URL(ref0), h = u.hostname.toLowerCase()
    if (!AZ_HOST.test(h) && h !== remote?.host) return undefined // a self-hosted server only when it is this repo's own origin
    const id = /\/pullrequest\/(\d{1,9})(?:\/|$)/.exec(u.pathname)?.[1]
    return id ? { id } : undefined
  } catch { return undefined }
}

const azId = (ref0: string, remote?: { host: string }): string => { const r = azRef(ref0, remote); if (!r || !('id' in r)) throw new Error('give the pull request link or number'); return r.id }

/** Where a pull request lives (its project URL and repository id), for the REST calls: a link or number, or a branch looked up first. */
const scopeOf = async (ref0: string, cwd?: string, remote?: { host: string }): Promise<AzScope> => {
  const r = azRef(ref0, remote)
  if (!r) throw new Error('that is not a pull request link or number on this repo\'s host')
  let id: string
  if ('id' in r) id = r.id
  else { const v = await azure.view(ref0, cwd, remote as never); if (!v.ok) throw new Error(v.why); id = String(v.pr.number) }
  const j = JSON.parse(await az(['repos', 'pr', 'show', '--id', id, '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd, 30_000)) as { repository?: { url?: string } }
  return azScope(j.repository?.url, id)
}
const api = azureApi(az, scopeOf)

export const azure: Forge = {
  kind: 'azure', label: 'Azure DevOps', cli: 'az', noun: 'pull request',
  async problem() {
    try { await az(['version', '--output', 'json']) } catch (e) { return isMissing(e) ? 'az is not installed. Install it with: brew install azure-cli' : 'az could not be run' }
    try { await az(['extension', 'show', '--name', 'azure-devops', '--output', 'none', '--only-show-errors']) } catch { return 'The Azure DevOps extension for az is not installed. Add it with: az extension add --name azure-devops' }
    try { await az(['account', 'show', '--output', 'none', '--only-show-errors']) } catch { return 'az is not signed in. Sign in with: az login' }
  },
  async list(cwd) { const j = JSON.parse(await az(['repos', 'pr', 'list', '--status', 'active', '--top', '40', '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd)) as AzPr[]; return (Array.isArray(j) ? j : []).flatMap((x) => (typeof x.pullRequestId === 'number' ? [{ number: x.pullRequestId, title: String(x.title ?? '') }] : [])) },
  async view(ref0, cwd, remote): Promise<PrLookup> {
    const r = azRef(ref0, remote)
    if (!r) return { ok: false, missing: false, why: 'that is not a pull request link or branch on this repo\'s host' }
    try {
      if ('id' in r) return toView(JSON.parse(await az(['repos', 'pr', 'show', '--id', r.id, '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd, 30_000)) as AzPr)
      const list = JSON.parse(await az(['repos', 'pr', 'list', '--source-branch', `refs/heads/${r.branch}`, '--status', 'all', '--top', '5', '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd, 30_000)) as AzPr[]
      const hit = Array.isArray(list) ? list.find((p) => String(p.status).toLowerCase() === 'active') ?? list[0] : undefined
      return hit ? toView(hit) : { ok: false, missing: true, why: 'not found' }
    } catch (e) {
      if (isMissing(e)) return { ok: false, missing: false, why: 'az is not installed' }
      const err = errText(e)
      if (/(pull request|TF401180)[^\n]*(not found|does not exist)|PullRequestNotFound/i.test(err)) return { ok: false, missing: true, why: 'not found' }
      return { ok: false, missing: false, why: firstLine(err, 'az failed') }
    }
  },
  comment: api.comment,
  review: api.review,
  ci: api.ci,
  act: {
    async merge(ref0, o, cwd, remote) { const id = azId(ref0, remote); await az(['repos', 'pr', 'update', '--id', id, '--status', 'completed', ...(o.method === 'squash' ? ['--squash', 'true'] : []), ...(o.deleteBranch ? ['--delete-source-branch', 'true'] : []), '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd, 60_000) },
    async review(ref0, verdict, cwd, remote) { await az(['repos', 'pr', 'set-vote', '--id', azId(ref0, remote), '--vote', verdict === 'approve' ? 'approve' : 'wait-for-author', '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd, 30_000) },
    async update(ref0, o, cwd, remote) { const id = azId(ref0, remote); const t = ['--detect', 'true', '--output', 'json', '--only-show-errors']; if (o.title) await az(['repos', 'pr', 'update', '--id', id, '--title', o.title, ...t], cwd, 30_000); if (o.body !== undefined) await az(['repos', 'pr', 'update', '--id', id, '--description', o.body, ...t], cwd, 30_000) },
  },
  async read(ref0, cwd, remote) {
    const r = azRef(ref0, remote)
    if (!r || !('id' in r)) return { ok: false, why: 'give the pull request link or number' }
    try {
      const j = JSON.parse(await az(['repos', 'pr', 'show', '--id', r.id, '--detect', 'true', '--output', 'json', '--only-show-errors'], cwd, 30_000)) as AzPr
      const v = toView(j)
      if (!v.ok) return { ok: false, why: v.why }
      const votes = (j.reviewers ?? []).map((x) => Number(x.vote) || 0).filter((x) => x !== 0)
      // ponytail: az has no pull request comment or build-status read command, so comments stay 0 and checks unknown.
      return { ok: true, read: { view: { ...v.pr, ...(j.lastMergeSourceCommit?.commitId ? { head: j.lastMergeSourceCommit.commitId } : {}) }, ...(j.title ? { title: j.title } : {}), conflict: String(j.mergeStatus).toLowerCase() === 'conflicts', comments: 0, reviews: votes.length, ...(votes.length ? { decision: votes.some((x) => x < 0) ? 'CHANGES_REQUESTED' : 'APPROVED' } : {}), lines: j.description ? [String(j.description).slice(0, 2000)] : [] } }
    } catch (e) { return { ok: false, why: isMissing(e) ? 'az is not installed' : firstLine(errText(e), 'az failed') } }
  },
  claim: /https:\/\/(?:dev\.azure\.com\/[\w.%-]+\/[\w.%-]+|[\w-]+\.visualstudio\.com(?:\/[\w.%-]+)?)\/_git\/[\w.%-]+\/pullrequest\/\d+/gi,
  create: { cmd: ['az', 'repos', 'pr', 'create'], flags: { '--target-branch': 'base', '--source-branch': 'head', '--title': 'text', '--description': 'text', '--draft': 'tf', '--detect': 'on' } },
  contract: (base, branch) => `\`${createLine(['az', 'repos', 'pr', 'create'], [['--detect', 'true'], ['--target-branch', base], ['--source-branch', branch], ['--title', "'<short title>'"], ['--description', "'<summary>'"]])}\``,
  rule: azRule,
}

/**
 * Only two read shapes are allowed outright: `az repos pr show --id N` and `az repos pr list`, with these flags and no `@` value (az expands `@file` into the value, which would read any file),
 * and never --organization/--project/--repository or --debug/--verbose. Anything else returns undefined, so it asks (outward) under policy.ts's rule for az.
 */
const AZ_FLAGS: Record<string, 'v' | 'b'> = { '--id': 'v', '--detect': 'v', '--output': 'v', '-o': 'v', '--only-show-errors': 'b', '--status': 'v', '--top': 'v', '--source-branch': 'v', '--target-branch': 'v' }
function azRule(a: string[]): RuleResult | undefined {
  if (a[0] !== 'repos' || a[1] !== 'pr' || !['show', 'list'].includes(a[2] ?? '')) return undefined
  const seen = new Set<string>()
  for (let i = 3; i < a.length; i++) {
    const f = a[i]!, kind = Object.hasOwn(AZ_FLAGS, f) ? AZ_FLAGS[f] : undefined
    if (!kind || seen.has(f)) return undefined
    seen.add(f)
    if (kind === 'v') { const v = a[++i]; if (v === undefined || v.startsWith('@') || v.startsWith('-')) return undefined }
  }
  if (a[2] === 'show' && !seen.has('--id')) return undefined
  return { r: 'allow', why: `az repos pr ${a[2]}` }
}
