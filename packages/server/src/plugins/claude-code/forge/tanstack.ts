// TanStack Source (source.tanstack.com) through its REST API with the owner's token (T3 source-control-tanstack-source). Unverified: no account here; tested against a fake server.
// A merge lands every layer below the pull request on its own (T3: "stackActions: false"), so `stack.merge` reads the stack and then makes that one merge.
import { forgeCall, forgeJson } from '../../sourcecontrol/gateway.js'
import { refOf, repoOf, tail, tokenProblem, why, WIP, type J } from './tokenforge.js'
import type { Forge, PrLookup, Remote } from './types.js'

const HOST = 'source.tanstack.com'
const LINK = /\/pull\/(\d{1,9})(?:[/?#]|$)/
const pp = (r: string, n: string | number): string => `/repos/${r}/pulls/${n}`
/** `owner/name`: the web spelling `@owner/name` drops its mark. */
const slug = (remote?: Remote): string => repoOf(remote ? { host: remote.host, path: remote.path.replace(/^\/@?/, '/') } : undefined, 'TanStack Source')

const viewOf = (j: J, r: string): PrLookup => {
  if (!Number.isInteger(j.number)) return { ok: false, missing: false, why: 'TanStack Source returned something unexpected' }
  return { ok: true, pr: { url: `https://${HOST}/@${r}/pull/${j.number}`, number: j.number, state: j.state === 'merged' ? 'merged' : j.state === 'closed' ? 'closed' : 'open', draft: !!j.draft || WIP.test(String(j.title ?? '')), head: typeof j.head === 'string' ? j.head : undefined, checks: 'unknown' } }
}
async function find(ref0: string, remote?: Remote): Promise<{ r: string; j: J } | { why: string; missing: boolean }> {
  const r = slug(remote)
  const ref = refOf(ref0, remote, [HOST], LINK)
  if (!ref) return { why: 'that is not a pull request link or number on TanStack Source', missing: false }
  try {
    if ('n' in ref) return { r, j: await forgeJson<J>('tanstack', { path: pp(r, ref.n) }) }
    for (const state of ['open', 'closed']) {
      const list = await forgeJson<{ items?: J[] }>('tanstack', { path: `/repos/${r}/pulls`, query: { state } })
      const hit = (list.items ?? []).find((p) => p.head === ref.branch)
      if (hit) return { r, j: hit }
    }
    return { why: 'not found', missing: true }
  } catch (e) { return { why: why(e, 'TanStack Source failed'), missing: (e as { status?: number }).status === 404 } }
}
const need = <T extends object>(f: T): Exclude<T, { why: string }> => { if ('why' in f) throw new Error(String((f as { why: string }).why)); return f as Exclude<T, { why: string }> }

/** The jobs of a run at this head, each with the run and job ids a log and a re-run are addressed by. */
async function jobs(f: { r: string; j: J }): Promise<{ run: string; job: string; name: string; ok: boolean }[]> {
  const sha = f.j.headSha ?? (await forgeJson<J>('tanstack', { path: pp(f.r, f.j.number) })).headSha
  if (!sha) return []
  const runs = await forgeJson<{ items?: J[] }>('tanstack', { path: `/repos/${f.r}/ci/runs`, query: { pull: f.j.number, limit: 20 } })
  const out: { run: string; job: string; name: string; ok: boolean }[] = []
  for (const run of (runs.items ?? []).filter((x) => x.headSha === sha).slice(0, 3)) {
    const d = await forgeJson<J>('tanstack', { path: `/repos/${f.r}/ci/runs/${encodeURIComponent(String(run.id))}` })
    for (const job of (d.jobs as J[] | undefined) ?? []) if (job.jobId) out.push({ run: String(run.id), job: String(job.jobId), name: String(job.name ?? job.key), ok: true })
  }
  // The check runs say which of them failed.
  const checks = await forgeJson<J[]>('tanstack', { path: `/repos/${f.r}/check-runs`, query: { sha } }).catch(() => [] as J[])
  const bad = new Set((Array.isArray(checks) ? checks : []).filter((c) => c.jobId && c.conclusion && !/^(success|neutral|skipped)$/i.test(String(c.conclusion))).map((c) => String(c.jobId)))
  return out.map((o) => ({ ...o, ok: !bad.has(o.job) }))
}

export const tanstack: Forge = {
  kind: 'tanstack', label: 'TanStack Source', cli: 'token', noun: 'pull request',
  async problem(remote) {
    if (remote && remote.host !== HOST) return `TanStack Source lives on ${HOST}, not ${remote.host.slice(0, 80)}`
    return tokenProblem('tanstack', HOST)
  },
  async list(_cwd, remote) {
    const j = await forgeJson<{ items?: J[] }>('tanstack', { path: `/repos/${slug(remote)}/pulls`, query: { state: 'open' } })
    return (j.items ?? []).slice(0, 40).flatMap((x) => (Number.isInteger(x.number) ? [{ number: x.number as number, title: String(x.title ?? '') }] : []))
  },
  async view(ref0, _cwd, remote) { const f = await find(ref0, remote); return 'j' in f ? viewOf(f.j, f.r) : { ok: false, missing: f.missing, why: f.why } },
  async read(ref0, _cwd, remote) {
    const f = await find(ref0, remote)
    if (!('j' in f)) return { ok: false, why: f.why }
    const d = await forgeJson<J>('tanstack', { path: pp(f.r, f.j.number) }).catch(() => f.j)
    const v = viewOf(d, f.r)
    if (!v.ok) return { ok: false, why: v.why }
    const mc = await forgeJson<J>('tanstack', { path: `${pp(f.r, f.j.number)}/checks` }).catch(() => undefined)
    const states = ((mc?.checks as J[] | undefined) ?? []).map((c) => String(c.state).toLowerCase())
    const checks = !mc ? 'unknown' : states.some((s) => /fail|error|cancel/.test(s)) ? 'failed' : states.some((s) => /pend|queue|progress|run/.test(s)) ? 'pending' : states.length ? 'passed' : 'none'
    return { ok: true, read: { view: { ...v.pr, checks }, title: String(d.title ?? ''), conflict: d.mergeable === false, comments: 0, reviews: Array.isArray(d.reviewRequests) ? d.reviewRequests.length : 0, lines: d.body ? [String(d.body).slice(0, 2000)] : [] } }
  },
  async comment(ref0, body, _cwd, remote) { const f = need(await find(ref0, remote)); await forgeCall('tanstack', { method: 'POST', path: `/repos/${f.r}/issues/${f.j.number}/comments`, body: { body } }) },
  async open(o, _cwd, remote) {
    const r = slug(remote)
    const j = await forgeJson<J>('tanstack', { method: 'POST', path: `/repos/${r}/pulls`, body: { title: o.title, head: o.head, base: o.base, ...(o.body.trim() ? { body: o.body } : {}), ...(o.draft ? { draft: true } : {}) } })
    if (!Number.isInteger(j?.number)) throw new Error('TanStack Source did not say which pull request it opened')
    return `https://${HOST}/@${r}/pull/${j.number}`
  },
  act: {
    async merge(ref0, o, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const d = await forgeJson<J>('tanstack', { path: pp(f.r, f.j.number) })
      if (!d.headSha) throw new Error('TanStack Source has not reported the pull request\'s head yet.')
      await forgeCall('tanstack', { method: 'PUT', path: `${pp(f.r, f.j.number)}/merge`, body: { merge_method: o.method === 'squash' ? 'squash' : 'merge', sha: d.headSha } })
    },
    async review(ref0, verdict, _cwd, remote) { const f = need(await find(ref0, remote)); await forgeCall('tanstack', { method: 'POST', path: `${pp(f.r, f.j.number)}/reviews`, body: { verdict: verdict === 'approve' ? 'approved' : 'changes_requested' } }) },
    async update(ref0, o, _cwd, remote) { const f = need(await find(ref0, remote)); await forgeCall('tanstack', { method: 'PATCH', path: pp(f.r, f.j.number), body: { ...(o.title ? { title: o.title } : {}), ...(o.body !== undefined ? { body: o.body } : {}) } }) },
  },
  ci: {
    async logs(ref0, lines, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const bad = (await jobs(f)).filter((x) => !x.ok).slice(0, 3)
      if (!bad.length) return 'No failed jobs for the current head.'
      const out: string[] = []
      for (const b of bad) {
        const base = `/repos/${f.r}/ci/runs/${encodeURIComponent(b.run)}/jobs/${encodeURIComponent(b.job)}/logs`
        // The first line's answer names every step's line count (x-log-steps), so the tail is one more read.
        const head = await forgeCall('tanstack', { path: base, query: { from: 1, to: 1 }, accept: 'text/plain' }).catch(() => undefined)
        let total = 0
        try { total = (JSON.parse(head?.headers.get('x-log-steps') ?? '[]') as { lines?: number }[]).reduce((n, s) => n + (Number(s.lines) || 0), 0) } catch { /* no step counts: the first line only */ }
        const text = !head ? '(the log could not be read)' : total <= 1 ? head.text : await forgeCall('tanstack', { path: base, query: { from: Math.max(1, total - lines + 1), to: total }, accept: 'text/plain' }).then((x) => x.text, () => head.text)
        out.push(`--- ${b.name.slice(0, 80)} ---`, tail(text, lines))
      }
      return out.join('\n')
    },
    async rerun(ref0, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const runs = new Set((await jobs(f)).filter((x) => !x.ok).map((x) => x.run))
      for (const id of runs) await forgeCall('tanstack', { method: 'POST', path: `/repos/${f.r}/ci/runs/${encodeURIComponent(id)}/rerun`, body: { failedOnly: true } })
      return runs.size ? `Re-running the failed jobs of ${runs.size} run${runs.size === 1 ? '' : 's'}.` : 'No failed TanStack Source runs for the current head.'
    },
  },
  stack: {
    async merge(ref0, o, cwd, remote) {
      const f = need(await find(ref0, remote))
      const st = await forgeJson<J>('tanstack', { path: `${pp(f.r, f.j.number)}/stack` })
      const layers = ((st.members as J[] | undefined) ?? []).map((m) => `#${m.number}`)
      await tanstack.act!.merge!(ref0, o, cwd, remote)
      return `Merging #${f.j.number}: TanStack Source lands every open layer below it (${layers.join(', ') || 'no other layers'}).`
    },
  },
  claim: /https:\/\/source\.tanstack\.com\/@?[\w.-]+\/[\w.-]+\/pull\/\d+/g,
  contract: () => 'stop there: no command opens a pull request on TanStack Source, and you never need a token. Tabs opens it from the Git tab with the owner\'s own sign-in',
  rule: () => undefined,
}
