// GitCafe (git.cafe) through its REST API with the owner's token (T3 source-control-gitcafe). Unverified: no account here; written from T3's driver and tested against a fake server.
// Stacks are native: `stack.merge` lands the selected pull request and every open layer below it, `stack.restack` rebases the stack, both fenced on the revision just read.
import { randomUUID } from 'node:crypto'
import { forgeCall, forgeJson } from '../../sourcecontrol/gateway.js'
import { refOf, repoOf, tail, tokenProblem, why, type J } from './tokenforge.js'
import type { Forge, PrLookup, Remote } from './types.js'

const HOSTS = ['git.cafe', 'staging.git.cafe']
const LINK = /\/pulls?\/(\d{1,9})(?:[/?#]|$)/
const pp = (r: string, n: string | number): string => `/repos/${r}/pulls/${n}`
const STATE: Record<string, 'open' | 'merged' | 'closed'> = { open: 'open', merged: 'merged', closed: 'closed' }
const hostOf = (remote?: Remote): string | undefined => (remote && HOSTS.includes(remote.host) ? remote.host : undefined)

const viewOf = (j: J, remote?: Remote, r?: string): PrLookup => {
  if (!Number.isInteger(j.number)) return { ok: false, missing: false, why: 'GitCafe returned something unexpected' }
  return { ok: true, pr: { url: `https://${hostOf(remote) ?? 'git.cafe'}/${r}/pulls/${j.number}`, number: j.number, state: STATE[String(j.state)] ?? 'open', draft: !!j.draft, head: j.sourceBranch, checks: 'unknown' } }
}
async function find(ref0: string, remote?: Remote): Promise<{ r: string; j: J; host?: string } | { why: string; missing: boolean }> {
  const r = repoOf(remote, 'GitCafe'), host = hostOf(remote)
  const ref = refOf(ref0, remote, HOSTS, LINK)
  if (!ref) return { why: 'that is not a pull request link or number on GitCafe', missing: false }
  try {
    if ('n' in ref) return { r, j: await forgeJson<J>('gitcafe', { path: pp(r, ref.n), ...(host ? { host } : {}) }), host }
    const list = await forgeJson<{ items?: J[] }>('gitcafe', { path: `/repos/${r}/pulls`, query: { limit: 100, sort: 'newest' }, ...(host ? { host } : {}) })
    const hit = (list.items ?? []).find((p) => p.sourceBranch === ref.branch)
    return hit ? { r, j: hit, host } : { why: 'not found among the newest 100 pull requests', missing: true }
  } catch (e) { return { why: why(e, 'GitCafe failed'), missing: (e as { status?: number }).status === 404 } }
}
const call = (host: string | undefined) => (c: Parameters<typeof forgeCall>[1]) => forgeCall('gitcafe', { ...c, ...(host ? { host } : {}) })
const need = <T extends object>(f: T): Exclude<T, { why: string }> => { if ('why' in f) throw new Error(String((f as { why: string }).why)); return f as Exclude<T, { why: string }> }
const FAILED_STACK = new Set(['failed', 'stopped', 'cancelled', 'reconciliation_required'])

export const gitcafe: Forge = {
  kind: 'gitcafe', label: 'GitCafe', cli: 'token', noun: 'pull request',
  async problem(remote) {
    if (remote && !hostOf(remote)) return `GitCafe lives on ${HOSTS.join(' and ')}, not ${remote.host.slice(0, 80)}`
    return tokenProblem('gitcafe', hostOf(remote))
  },
  async list(_cwd, remote) {
    const r = repoOf(remote, 'GitCafe')
    const j = await forgeJson<{ items?: J[] }>('gitcafe', { path: `/repos/${r}/pulls`, query: { limit: 40, sort: 'newest', state: 'open' }, ...(hostOf(remote) ? { host: hostOf(remote)! } : {}) })
    return (j.items ?? []).flatMap((x) => (Number.isInteger(x.number) ? [{ number: x.number as number, title: String(x.title ?? '') }] : []))
  },
  async view(ref0, _cwd, remote) { const f = await find(ref0, remote); return 'j' in f ? viewOf(f.j, remote, f.r) : { ok: false, missing: f.missing, why: f.why } },
  async read(ref0, _cwd, remote) {
    const f = await find(ref0, remote)
    if (!('j' in f)) return { ok: false, why: f.why }
    const v = viewOf(f.j, remote, f.r)
    if (!v.ok) return { ok: false, why: v.why }
    // The list rows carry no description or merge state: the pull and its status are read for the answer.
    const [d, st] = await Promise.all([forgeJson<J>('gitcafe', { path: pp(f.r, f.j.number), ...(f.host ? { host: f.host } : {}) }).catch(() => f.j), forgeJson<J>('gitcafe', { path: `${pp(f.r, f.j.number)}/status`, ...(f.host ? { host: f.host } : {}) }).catch(() => undefined)])
    const failing = Number(st?.checks?.failing) || 0, pending = Number(st?.checks?.pending) || 0, total = Number(st?.checks?.total) || 0
    return { ok: true, read: { view: { ...v.pr, checks: !st ? 'unknown' : failing ? 'failed' : pending ? 'pending' : total ? 'passed' : 'none' }, title: String(d.title ?? ''), conflict: String(st?.merge?.conflicts) === 'conflicting', comments: 0, reviews: 0, lines: d.description ? [String(d.description).slice(0, 2000)] : [] } }
  },
  async comment(ref0, body, _cwd, remote) { const f = need(await find(ref0, remote)); await call(f.host)({ method: 'POST', path: `${pp(f.r, f.j.number)}/comments/`, body: { body } }) },
  async open(o, _cwd, remote) {
    const r = repoOf(remote, 'GitCafe'), host = hostOf(remote)
    const repo = await forgeJson<J>('gitcafe', { path: `/repos/${r}`, ...(host ? { host } : {}) })
    if (!repo?.id) throw new Error('GitCafe did not name the repository')
    const j = await forgeJson<J>('gitcafe', { method: 'POST', path: `/repos/${r}/pulls`, body: { repo: repo.id, source: o.head, target: o.base, title: o.title, ...(o.body.trim() ? { description: o.body } : {}), ...(o.draft ? { draft: true } : {}) }, ...(host ? { host } : {}) })
    if (!Number.isInteger(j?.number)) throw new Error('GitCafe did not say which pull request it opened')
    return `https://${host ?? 'git.cafe'}/${r}/pulls/${j.number}`
  },
  act: {
    async merge(ref0, o, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const d = await forgeJson<J>('gitcafe', { path: pp(f.r, f.j.number), ...(f.host ? { host: f.host } : {}) })
      const base = d.observedBaseOid
      if (!d.headOid || !base) throw new Error('GitCafe has not reported the pull request\'s head and base yet. Refresh and try again.')
      const out = await forgeJson<J>('gitcafe', { method: 'POST', path: `${pp(f.r, f.j.number)}/merge`, body: { requestId: randomUUID(), expectedVersion: d.version, headOid: d.headOid, baseOid: base, strategy: o.method ?? 'merge' }, ...(f.host ? { host: f.host } : {}) })
      if (out?.state === 'failed') throw new Error(`GitCafe did not merge it: ${String(out.reason ?? 'it was refused').slice(0, 160)}`)
    },
    async review(ref0, verdict, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const d = await forgeJson<J>('gitcafe', { path: pp(f.r, f.j.number), ...(f.host ? { host: f.host } : {}) })
      if (!d.headOid) throw new Error('GitCafe has not reported the pull request\'s head')
      await call(f.host)({ method: 'POST', path: `${pp(f.r, f.j.number)}/reviews`, body: { verdict: verdict === 'request_changes' ? 'request_changes' : 'approve', commitOid: d.headOid, expectedVersion: d.version, requestId: randomUUID() } })
    },
    async update(ref0, o, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const d = await forgeJson<J>('gitcafe', { path: pp(f.r, f.j.number), ...(f.host ? { host: f.host } : {}) })
      await call(f.host)({ method: 'PATCH', path: pp(f.r, f.j.number), body: { expectedVersion: d.version, ...(o.title ? { title: o.title } : {}), ...(o.body !== undefined ? { description: o.body } : {}) } })
    },
  },
  // GitCafe holds the log of a check its GitHub mirror ran, and re-runs a native Actions run; a check it ran itself has neither.
  ci: {
    async logs(ref0, lines, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const d = await forgeJson<J>('gitcafe', { path: pp(f.r, f.j.number), ...(f.host ? { host: f.host } : {}) })
      if (!d.headOid || !/^[0-9a-f]{7,64}$/i.test(String(d.headOid))) return 'GitCafe has not reported the pull request\'s head.'
      const checks = await forgeJson<{ items?: J[] }>('gitcafe', { path: `/repos/${f.r}/commits/${d.headOid}/checks`, ...(f.host ? { host: f.host } : {}) })
      const bad = (checks.items ?? []).filter((c) => c.conclusion && !/^(success|neutral|skipped)$/i.test(String(c.conclusion))).slice(0, 3)
      if (!bad.length) return 'No failed checks for the current head.'
      const out: string[] = []
      for (const c of bad) {
        const id = /\/jobs?\/(\d{1,12})/.exec(String(c.detailsUrl ?? ''))?.[1]
        out.push(`--- ${String(c.name).slice(0, 80)} ---`, id ? await forgeCall('gitcafe', { path: `/repos/${f.r}/ci/github/checks/${id}/log`, query: { tailBytes: 262144 }, ...(f.host ? { host: f.host } : {}) }).then((x) => tail(String((JSON.parse(x.text) as J).content ?? ''), lines), () => '(the log could not be read)') : 'GitCafe holds no log for this check. Open its link.')
      }
      return out.join('\n')
    },
    async rerun(ref0, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const d = await forgeJson<J>('gitcafe', { path: pp(f.r, f.j.number), ...(f.host ? { host: f.host } : {}) })
      if (!d.headOid || !/^[0-9a-f]{7,64}$/i.test(String(d.headOid))) return 'GitCafe has not reported the pull request\'s head.'
      const checks = await forgeJson<{ items?: J[] }>('gitcafe', { path: `/repos/${f.r}/commits/${d.headOid}/checks`, ...(f.host ? { host: f.host } : {}) })
      const runs = new Set((checks.items ?? []).filter((c) => c.conclusion && !/^(success|neutral|skipped)$/i.test(String(c.conclusion))).map((c) => /\/actions\/runs\/(actwfrun_[A-Za-z0-9]{1,60})/.exec(String(c.detailsUrl ?? ''))?.[1]).filter((x): x is string => !!x))
      for (const id of runs) await call(f.host)({ method: 'POST', path: `/repos/${f.r}/actions/runs/${id}/rerun` })
      return runs.size ? `Re-running ${runs.size} run${runs.size === 1 ? '' : 's'}.` : 'No failed GitCafe runs for the current head. A check from the GitHub mirror is run again on GitHub.'
    },
  },
  stack: {
    async merge(ref0, o, _cwd, remote) { return land(ref0, true, o.method, remote) },
    async restack(ref0, _cwd, remote) { return land(ref0, false, undefined, remote) },
  },
  claim: /https:\/\/(?:staging\.)?git\.cafe\/[\w.-]+\/[\w.-]+\/pulls?\/\d+/g,
  contract: () => 'stop there: no command opens a pull request on GitCafe, and you never need a token. Tabs opens it from the Git tab with the owner\'s own sign-in',
  rule: () => undefined,
}

/** Land through (or restack) the stack the pull request is in. The stack and every open layer are read first; the call is fenced on the revision read. */
async function land(ref0: string, merge: boolean, method: 'squash' | 'merge' | 'rebase' | undefined, remote?: Remote): Promise<string> {
  const f = need(await find(ref0, remote))
  const host = f.host ? { host: f.host } : {}
  const { stack } = await forgeJson<{ stack?: J | null }>('gitcafe', { path: `${pp(f.r, f.j.number)}/stack`, ...host })
  if (!stack) throw new Error('This pull request is not in a stack.')
  const members = (stack.members as J[] | undefined ?? []).slice().sort((a, b) => a.position - b.position)
  const at = members.findIndex((m) => m.pullRequestNumber === f.j.number)
  if (at < 0) throw new Error('The stack changed. Read it again first.')
  const moving = (merge ? members.slice(0, at + 1) : members).filter((m) => m.state !== 'merged')
  if (!moving.length) throw new Error('No open layer to merge.')
  if (moving.some((m) => m.state !== 'open' || m.draft)) throw new Error('A layer is closed or a draft.')
  const out = await forgeJson<J>('gitcafe', { method: 'POST', path: `/repos/${f.r}/pulls/stacks/${stack.number}/${merge ? 'land-through' : 'restack'}`, body: merge ? { expectedRevision: stack.revision, requestId: randomUUID(), throughPullRequestNumber: f.j.number, strategy: method ?? 'merge' } : { expectedRevision: stack.revision, requestId: randomUUID() }, ...host })
  if (FAILED_STACK.has(String(out?.state))) throw new Error(`GitCafe's stack operation ${String(out.state)}.`)
  return `${merge ? 'Merging' : 'Restacking'} ${moving.length} layer${moving.length === 1 ? '' : 's'} of the stack (${moving.map((m) => `#${m.pullRequestNumber}`).join(', ')}).`
}
