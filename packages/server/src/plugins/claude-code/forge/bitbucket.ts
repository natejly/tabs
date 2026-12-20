// Bitbucket Cloud through its REST API with the owner's token (T3 source-control-bitbucket). Supersedes the old "Tabs never stores tokens" stance on the owner's "Match T3 fully".
// The token is the owner's (Settings > Connections, or the server environment): the worker only pushes, and the server opens, reads and merges. Every call is a fixed template in sourcecontrol/hosts.ts.
// Unverified: written from Bitbucket's public REST docs and T3's driver, tested against a fake server.
import { forgeJson, forgeCall } from '../../sourcecontrol/gateway.js'
import { refOf, repoOf, tail, tokenProblem, why, type J } from './tokenforge.js'
import type { Forge, PrLookup, Remote } from './types.js'

const HOSTS = ['bitbucket.org']
const LINK = /\/pull-requests\/(\d{1,9})(?:[/?#]|$)/
const enc = encodeURIComponent
const STATE: Record<string, 'open' | 'merged' | 'closed'> = { OPEN: 'open', MERGED: 'merged', DECLINED: 'closed', SUPERSEDED: 'closed' }
const prPath = (r: string, n: string): string => `/repositories/${r}/pullrequests/${n}`

const viewOf = (j: J): PrLookup => {
  const url = j.links?.html?.href
  if (typeof url !== 'string' || !Number.isInteger(j.id)) return { ok: false, missing: false, why: 'Bitbucket returned something unexpected' }
  return { ok: true, pr: { url, number: j.id, state: STATE[String(j.state).toUpperCase()] ?? 'open', draft: !!j.draft, head: j.source?.branch?.name, checks: 'unknown' } }
}

/** The pull request a reference means: a number or link reads it directly, a branch is looked up among the repo's newest. */
async function find(ref0: string, remote?: Remote): Promise<{ r: string; j: J } | { why: string; missing: boolean }> {
  const r = repoOf(remote, 'Bitbucket')
  const ref = refOf(ref0, remote, HOSTS, LINK)
  if (!ref) return { why: 'that is not a pull request link or number on Bitbucket', missing: false }
  try {
    if ('n' in ref) return { r, j: await forgeJson<J>('bitbucket', { path: prPath(r, ref.n) }) }
    const list = await forgeJson<{ values?: J[] }>('bitbucket', { path: `/repositories/${r}/pullrequests`, query: { state: 'OPEN', pagelen: 50, q: `source.branch.name = "${ref.branch.replace(/["\\]/g, '')}"` } })
    const hit = list.values?.[0]
    return hit ? { r, j: hit } : { why: 'not found', missing: true }
  } catch (e) { const s = (e as { status?: number }).status; return { why: why(e, 'Bitbucket failed'), missing: s === 404 } }
}

const latestPipeline = async (r: string, j: J): Promise<J | undefined> => {
  const list = await forgeJson<{ values?: J[] }>('bitbucket', { path: `/repositories/${r}/pipelines`, query: { sort: '-created_on', pagelen: 30 } })
  const head = j.source?.branch?.name
  return (list.values ?? []).find((p) => p.target?.pullrequest?.id === j.id || (p.target?.ref_name === head && p.target?.commit?.hash === j.source?.commit?.hash))
}
const FAILED = /^(FAILED|ERROR|STOPPED|EXPIRED)$/i

export const bitbucket: Forge = {
  kind: 'bitbucket', label: 'Bitbucket', cli: 'token', noun: 'pull request',
  async problem(remote) {
    if (remote && remote.host !== 'bitbucket.org') return `Tabs reads Bitbucket Cloud only (bitbucket.org), not ${remote.host.slice(0, 80)}`
    return tokenProblem('bitbucket')
  },
  async list(_cwd, remote) {
    const r = repoOf(remote, 'Bitbucket')
    const j = await forgeJson<{ values?: J[] }>('bitbucket', { path: `/repositories/${r}/pullrequests`, query: { state: 'OPEN', pagelen: 40, fields: 'values.id,values.title' } })
    return (j.values ?? []).flatMap((x) => (Number.isInteger(x.id) ? [{ number: x.id as number, title: String(x.title ?? '') }] : []))
  },
  async view(ref0, _cwd, remote) { const f = await find(ref0, remote); return 'j' in f ? viewOf(f.j) : { ok: false, missing: f.missing, why: f.why } },
  async read(ref0, _cwd, remote) {
    const f = await find(ref0, remote)
    if (!('j' in f)) return { ok: false, why: f.why }
    const v = viewOf(f.j)
    if (!v.ok) return { ok: false, why: v.why }
    const parts = (Array.isArray(f.j.participants) ? f.j.participants : []) as J[]
    const changes = parts.some((p) => p.state === 'changes_requested'), approved = parts.some((p) => p.approved === true)
    let conflict = false
    try { const c = await forgeJson<{ values?: unknown[] }>('bitbucket', { path: `${prPath(f.r, String(f.j.id))}/conflicts` }); conflict = (c.values?.length ?? 0) > 0 } catch { /* no conflicts route on this account: not a conflict */ }
    return { ok: true, read: { view: v.pr, title: String(f.j.title ?? ''), conflict, comments: Number(f.j.comment_count) || 0, reviews: parts.filter((p) => p.approved || p.state === 'changes_requested').length, ...(changes ? { decision: 'changes requested' } : approved ? { decision: 'approved' } : {}), lines: f.j.description ? [String(f.j.description).slice(0, 2000)] : [] } }
  },
  async comment(ref0, body, _cwd, remote) {
    const f = await find(ref0, remote)
    if (!('j' in f)) throw new Error(f.why)
    await forgeCall('bitbucket', { method: 'POST', path: `${prPath(f.r, String(f.j.id))}/comments`, body: { content: { raw: body } } })
  },
  async open(o, _cwd, remote) {
    const r = repoOf(remote, 'Bitbucket')
    const j = await forgeJson<J>('bitbucket', { method: 'POST', path: `/repositories/${r}/pullrequests`, body: { title: o.title, description: o.body, draft: o.draft, source: { branch: { name: o.head } }, destination: { branch: { name: o.base } } } })
    const url = j?.links?.html?.href
    if (typeof url !== 'string') throw new Error('Bitbucket did not say where the pull request is')
    return url
  },
  act: {
    async merge(ref0, o, _cwd, remote) {
      const f = await find(ref0, remote)
      if (!('j' in f)) throw new Error(f.why)
      await forgeCall('bitbucket', { method: 'POST', path: `${prPath(f.r, String(f.j.id))}/merge`, body: { merge_strategy: o.method === 'squash' ? 'squash' : o.method === 'rebase' ? 'fast_forward' : 'merge_commit', close_source_branch: false } })
    },
    async review(ref0, verdict, _cwd, remote) {
      const f = await find(ref0, remote)
      if (!('j' in f)) throw new Error(f.why)
      await forgeCall('bitbucket', { method: 'POST', path: `${prPath(f.r, String(f.j.id))}/${verdict === 'approve' ? 'approve' : 'request-changes'}` })
    },
    async update(ref0, o, _cwd, remote) {
      const f = await find(ref0, remote)
      if (!('j' in f)) throw new Error(f.why)
      await forgeCall('bitbucket', { method: 'PUT', path: prPath(f.r, String(f.j.id)), body: { ...(o.title ? { title: o.title } : {}), ...(o.body !== undefined ? { description: o.body } : {}) } })
    },
  },
  // Pipelines need a token with the pipeline scopes (read to see a log, write to run it again): a 403 says so.
  ci: {
    async logs(ref0, lines, _cwd, remote) {
      const f = await find(ref0, remote)
      if (!('j' in f)) throw new Error(f.why)
      const p = await latestPipeline(f.r, f.j)
      if (!p?.uuid) return 'No pipeline for this pull request.'
      const steps = await forgeJson<{ values?: J[] }>('bitbucket', { path: `/repositories/${f.r}/pipelines/${enc(String(p.uuid))}/steps` })
      const bad = (steps.values ?? []).filter((s) => FAILED.test(String(s.state?.result?.name ?? ''))).slice(0, 3)
      if (!bad.length) return 'No failed steps in the latest pipeline.'
      const out: string[] = []
      for (const s of bad) {
        const log = await forgeCall('bitbucket', { path: `/repositories/${f.r}/pipelines/${enc(String(p.uuid))}/steps/${enc(String(s.uuid))}/log`, accept: 'text/plain', offsite: true }).then((x) => tail(x.text, lines), () => '(the log could not be read)')
        out.push(`--- ${String(s.name ?? 'step').slice(0, 80)} ---`, log)
      }
      return out.join('\n')
    },
    async rerun(ref0, _cwd, remote) {
      const f = await find(ref0, remote)
      if (!('j' in f)) throw new Error(f.why)
      const p = await latestPipeline(f.r, f.j)
      if (!p?.uuid) return 'No pipeline for this pull request.'
      const t = p.target as J
      if (!/^COMPLETED$/i.test(String(p.state?.name))) return 'The latest pipeline has not finished, so there is nothing to run again.'
      // Only a branch pipeline can be repeated from the API; a pull request pipeline is run again in Bitbucket.
      if (t?.type !== 'pipeline_ref_target' || !t.ref_name) return 'Bitbucket\'s API cannot repeat this pipeline as it ran. Run it again in Bitbucket.'
      await forgeCall('bitbucket', { method: 'POST', path: `/repositories/${f.r}/pipelines/`, body: { target: { type: 'pipeline_ref_target', ref_type: t.ref_type ?? 'branch', ref_name: t.ref_name, ...(t.selector ? { selector: t.selector } : {}), ...(t.commit?.hash ? { commit: { type: 'commit', hash: t.commit.hash } } : {}) } } })
      return `Running pipeline again for ${String(t.ref_name).slice(0, 80)}.`
    },
  },
  claim: /https:\/\/bitbucket\.org\/[\w.-]+\/[\w.-]+\/pull-requests\/\d+/g,
  contract: () => 'stop there: no command opens a pull request on Bitbucket, and you never need a token. Tabs opens it from the Git tab with the owner\'s own sign-in',
  rule: () => undefined,
}
