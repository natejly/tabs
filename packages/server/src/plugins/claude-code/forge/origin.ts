// Cursor Origin (origin.cursor.com) through its REST API (T3 source-control-cursor-origin). The token is the one `origin auth token` prints, or one the owner saved or set in the server environment.
// Unverified: no account here; tested against a fake server.
import { forgeCall, forgeJson } from '../../sourcecontrol/gateway.js'
import { refOf, repoOf, tail, tokenProblem, why, type J } from './tokenforge.js'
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

const headOf = (j: J): string | undefined => j.head?.sha ?? j.version?.headSha
const who = (a: J | undefined | null): string => String(a?.user?.handle ?? a?.user?.email ?? a?.user?.displayName ?? a?.name ?? '?').slice(0, 60)
const oneLine = (x: unknown): string => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 400)
const BAD = /fail|error|cancel|timed|action_required/i
/** Every page of a list (Origin pages with nextPageToken), capped so a huge pull request cannot hold the call. */
async function pages(path: string, key: string, max = 5): Promise<J[]> {
  const out: J[] = []
  let token: string | undefined
  for (let i = 0; i < max; i++) {
    const j = await forgeJson<J>('origin', { path, query: { pageSize: 100, ...(token ? { pageToken: token } : {}) } })
    out.push(...((j?.[key] as J[] | undefined) ?? []))
    token = typeof j?.nextPageToken === 'string' && j.nextPageToken ? j.nextPageToken : undefined
    if (!token) break
  }
  return out
}
const quote = (p: string): string => (/[\s"\\]/.test(p) ? JSON.stringify(p) : p)
/** Origin sends each file's hunks as `patch`; a file too large to show has none. */
const patchOf = (files: J[]): string => files.map((f) => {
  const name = String(f.filename ?? '?'), old = String(f.previousFilename || name), added = f.status === 'added', gone = f.status === 'removed' || f.status === 'deleted'
  const head = [`diff --git ${quote(`a/${old}`)} ${quote(`b/${name}`)}`, ...(added ? ['new file mode 100644'] : gone ? ['deleted file mode 100644'] : []), ...(old !== name ? [`rename from ${quote(old)}`, `rename to ${quote(name)}`] : [])]
  return f.patch ? [...head, `--- ${added ? '/dev/null' : quote(`a/${old}`)}`, `+++ ${gone ? '/dev/null' : quote(`b/${name}`)}`, String(f.patch).replace(/\n+$/, '')].join('\n') : `${head.join('\n')}\n(too large to show: read it from the checkout)`
}).join('\n')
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
  // CI: Origin's check runs carry a title and a details link, not a log (T3 shows the same). Re-running is not offered by Origin.
  ci: {
    async logs(ref0, lines, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const sha = headOf(f.j)
      if (!sha) return 'Cursor Origin has not reported the pull request\'s head yet.'
      const runs = await pages(`${rp(f.r)}/commits/${sha}/check-runs`, 'checkRuns', 2)
      const bad = runs.filter((c) => BAD.test(String(c.conclusion))).slice(0, 5)
      if (!bad.length) return runs.length ? 'No failed checks for the current head.' : 'No checks reported for the current head.'
      return tail(bad.map((c) => [`--- ${oneLine(c.name).slice(0, 80)} (${String(c.conclusion).toLowerCase()}) ---`, oneLine(c.output?.title) || '(no summary)', typeof c.detailsUrl === 'string' && /^https:\/\//.test(c.detailsUrl) ? `Log: ${c.detailsUrl.slice(0, 300)} (Cursor Origin sends no log text; open the link)` : '(no link to the log)'].join('\n')).join('\n'), lines)
    },
    async rerun() { return 'Cursor Origin has no endpoint to re-run checks: push a commit, or re-run them on cursor.com.' },
  },
  // Review: files with their hunks, threads (comments carry a thread with path and lines), replies, resolve, and inline comments sent as a review.
  review: {
    async diff(ref0, _cwd, remote) { const f = need(await find(ref0, remote)); return patchOf(await pages(`${pp(f.r, f.j.number)}/files`, 'files')) || 'No changes.' },
    async threads(ref0, _cwd, remote) {
      const f = need(await find(ref0, remote))
      const head = headOf(f.j)
      const by = new Map<string, { id: string; path: string; line: number | string; done: boolean; old: boolean; cs: string[] }>()
      for (const c of await pages(`${pp(f.r, f.j.number)}/comments`, 'comments')) {
        const t = c.thread as J | undefined
        if (!t?.path || typeof t.id !== 'string') continue
        const e: { id: string; path: string; line: number | string; done: boolean; old: boolean; cs: string[] } = by.get(t.id) ?? { id: t.id, path: String(t.path), line: t.endLine ?? t.startLine ?? '?', done: !!t.resolvedAt, old: !!(head && t.version?.headSha && t.version.headSha !== head), cs: [] }
        e.cs.push(`  ${who(c.author)}: ${oneLine(c.body)}`)
        by.set(t.id, e)
      }
      return [...by.values()].map((e) => [`${e.id} · ${e.path}:${e.line} · ${e.done ? 'resolved' : 'open'}${e.old ? ' (outdated)' : ''}`, ...e.cs].join('\n')).join('\n') || 'No threads.'
    },
    async reply(ref0, thread, body, _cwd, remote) {
      if (!/^[\w.-]{1,100}$/.test(thread)) throw new Error('"thread" must be an id from threads')
      const f = need(await find(ref0, remote)); await forgeCall('origin', { method: 'POST', path: `${pp(f.r, f.j.number)}/comments`, body: { body, threadId: thread } })
    },
    async resolve(ref0, thread, on, _cwd, remote) {
      if (!/^[\w.-]{1,100}$/.test(thread)) throw new Error('"thread" must be an id from threads')
      const f = need(await find(ref0, remote)); await forgeCall('origin', { method: 'PATCH', path: `${rp(f.r)}/pulls/threads/${thread}`, body: { resolved: on } })
    },
    async lineComment(ref0, c, _cwd, remote) {
      const f = need(await find(ref0, remote))
      await forgeCall('origin', { method: 'POST', path: `${pp(f.r, f.j.number)}/reviews`, body: { verdict: 'comment', body: '', comments: [{ body: c.body, inline: { path: c.path, side: 'right', startLine: c.line, endLine: c.line } }] } })
    },
  },
  claim: /https:\/\/cursor\.com\/codebase\/[\w.-]+\/[\w.-]+\/pull\/\d+/g,
  contract: () => 'stop there: no command opens a pull request on Cursor Origin, and you never need a token. Tabs opens it from the Git tab with the owner\'s own sign-in',
  rule: () => undefined,
}
