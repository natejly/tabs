// Cursor Origin (origin.cursor.com) through its REST API (T3 source-control-cursor-origin). The token is the one `origin auth token` prints, or one the owner saved or set in the server environment.
// Unverified: no account here; tested against a fake server.
import { forgeCall, forgeJson } from '../../sourcecontrol/gateway.js'
import { refOf, repoOf, tokenProblem, why, type J } from './tokenforge.js'
import type { Forge, PrLookup, Remote } from './types.js'

const GIT_HOST = 'origin.cursor.com'
const WEB = 'https://cursor.com/codebase'
const LINK = /\/pull\/(\d{1,9})(?:[/?#]|$)/
const rp = (r: string): string => `/v1/origin/repos/${r}`
const pp = (r: string, n: string | number): string => `${rp(r)}/pulls/${n}`

const viewOf = (j: J, r: string): PrLookup => {
  if (!Number.isInteger(j.number)) return { ok: false, missing: false, why: 'Cursor Origin returned something unexpected' }
  const st = String(j.state).toLowerCase()
  return { ok: true, pr: { url: typeof j.webUrl === 'string' ? j.webUrl : `${WEB}/${r}/pull/${j.number}`, number: j.number, state: j.merged || st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open', draft: !!j.draft, head: j.head?.ref, checks: 'unknown' } }
}
async function find(ref0: string, remote?: Remote): Promise<{ r: string; j: J } | { why: string; missing: boolean }> {
  const r = repoOf(remote, 'Cursor Origin')
  const ref = refOf(ref0, remote, ['cursor.com', 'www.cursor.com', GIT_HOST], LINK)
  if (!ref) return { why: 'that is not a pull request link or number on Cursor Origin', missing: false }
  try {
    if ('n' in ref) return { r, j: await forgeJson<J>('origin', { path: pp(r, ref.n) }) }
    const list = await forgeJson<{ pullRequests?: J[] }>('origin', { path: `${rp(r)}/pulls`, query: { state: 'all', pageSize: 100 } })
    const hit = (list.pullRequests ?? []).find((p) => p.head?.ref === ref.branch)
    return hit ? { r, j: hit } : { why: 'not found among the newest 100 pull requests', missing: true }
  } catch (e) { return { why: why(e, 'Cursor Origin failed'), missing: (e as { status?: number }).status === 404 } }
}
const need = <T extends object>(f: T): Exclude<T, { why: string }> => { if ('why' in f) throw new Error(String((f as { why: string }).why)); return f as Exclude<T, { why: string }> }

export const origin: Forge = {
  kind: 'origin', label: 'Cursor Origin', cli: 'token', noun: 'pull request',
  async problem(remote) {
    if (remote && remote.host !== GIT_HOST) return `Cursor Origin lives on ${GIT_HOST}, not ${remote.host.slice(0, 80)}`
    return tokenProblem('origin', 'api.cursor.com') ?? undefined
  },
  async list(_cwd, remote) {
    const j = await forgeJson<{ pullRequests?: J[] }>('origin', { path: `${rp(repoOf(remote, 'Cursor Origin'))}/pulls`, query: { state: 'open', pageSize: 40 } })
    return (j.pullRequests ?? []).flatMap((x) => (Number.isInteger(x.number) ? [{ number: x.number as number, title: String(x.title ?? '') }] : []))
  },
  async view(ref0, _cwd, remote) { const f = await find(ref0, remote); return 'j' in f ? viewOf(f.j, f.r) : { ok: false, missing: f.missing, why: f.why } },
  async read(ref0, _cwd, remote) {
    const f = await find(ref0, remote)
    if (!('j' in f)) return { ok: false, why: f.why }
    const v = viewOf(f.j, f.r)
    if (!v.ok) return { ok: false, why: v.why }
    const sha = f.j.head?.sha ?? f.j.version?.headSha
    const runs = sha ? await forgeJson<{ checkRuns?: J[] }>('origin', { path: `${rp(f.r)}/commits/${sha}/check-runs` }).catch(() => undefined) : undefined
    const cs = runs?.checkRuns ?? []
    const checks = !runs ? 'unknown' : cs.some((c) => /fail|error|cancel|timed/i.test(String(c.conclusion))) ? 'failed' : cs.some((c) => String(c.status).toLowerCase() !== 'completed') ? 'pending' : cs.length ? 'passed' : 'none'
    const rv = await forgeJson<{ reviews?: J[] }>('origin', { path: `${pp(f.r, f.j.number)}/reviews` }).catch(() => undefined)
    return { ok: true, read: { view: { ...v.pr, checks }, title: String(f.j.title ?? ''), conflict: String(f.j.version?.potentialMergeCommit?.state).toLowerCase() === 'conflicted', comments: 0, reviews: rv?.reviews?.length ?? 0, lines: f.j.body ? [String(f.j.body).slice(0, 2000)] : [] } }
  },
  async comment(ref0, body, _cwd, remote) { const f = need(await find(ref0, remote)); await forgeCall('origin', { method: 'POST', path: `${pp(f.r, f.j.number)}/comments`, body: { body } }) },
  async open(o, _cwd, remote) {
    const r = repoOf(remote, 'Cursor Origin')
    const j = await forgeJson<J>('origin', { method: 'POST', path: `${rp(r)}/pulls`, body: { title: o.title, body: o.body, head: o.head, base: o.base, draft: o.draft } })
    if (!Number.isInteger(j?.number)) throw new Error('Cursor Origin did not say which pull request it opened')
    return typeof j.webUrl === 'string' ? j.webUrl : `${WEB}/${r}/pull/${j.number}`
  },
  act: {
    async merge(ref0, o, _cwd, remote) {
      const f = need(await find(ref0, remote))
      if (o.method === 'rebase') throw new Error('Cursor Origin has no rebase merge: use merge or squash')
      await forgeCall('origin', { method: 'POST', path: `${pp(f.r, f.j.number)}/merge`, body: { method: o.method === 'squash' ? 'squash' : 'merge', expectedHeadSha: f.j.head?.sha ?? f.j.version?.headSha } })
    },
    async review(ref0, verdict, _cwd, remote) { const f = need(await find(ref0, remote)); await forgeCall('origin', { method: 'POST', path: `${pp(f.r, f.j.number)}/reviews`, body: { verdict: verdict === 'approve' ? 'approve' : 'request_changes' } }) },
    async update(ref0, o, _cwd, remote) { const f = need(await find(ref0, remote)); await forgeCall('origin', { method: 'PATCH', path: pp(f.r, f.j.number), body: { ...(o.title ? { title: o.title } : {}), ...(o.body !== undefined ? { body: o.body } : {}) } }) },
  },
  claim: /https:\/\/cursor\.com\/codebase\/[\w.-]+\/[\w.-]+\/pull\/\d+/g,
  contract: () => 'stop there: no command opens a pull request on Cursor Origin, and you never need a token. Tabs opens it from the Git tab with the owner\'s own sign-in',
  rule: () => undefined,
}
