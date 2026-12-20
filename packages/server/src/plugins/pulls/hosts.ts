// Azure DevOps and Forgejo pull requests on the Pull requests page (T3 git-review-37 "every host"): read-only lists through az and tea, one call per repository the owner added whose origin is on that host. Unverified (no account here); a missing or signed-out CLI is an empty list. Acting on a row stays on the host's own site.
import { az } from '../claude-code/forge/azure.js'
import { detectForge, forgeOff, remoteOf } from '../claude-code/forge/index.js'
import { tea } from '../claude-code/forge/forgejo.js'
import type { Remote } from '../claude-code/forge/types.js'
import { config } from '../claude-code/store.js'
import type { Ctx } from '../../ctx.js'
import type { PrRow, StateFilter } from './pulls.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- CLI JSON, read defensively
const s = (x: unknown, n = 300): string => (typeof x === 'string' ? x.slice(0, n) : '')
const WIP = /^\s*(\[wip\]|wip:|draft:|\[draft\])/i
const MAX_REPOS = 10

export interface Grouped { review: PrRow[]; authored: PrRow[]; others: PrRow[] }
const empty = (): Grouped => ({ review: [], authored: [], others: [] })

export function azureRow(j: J): { row: PrRow; author: string; reviewers: { id: string; vote: number }[] } | undefined {
  const web = s(j.repository?.webUrl, 400)
  if (!/^https:\/\/[\w.-]+(:\d+)?\//.test(web) || typeof j.pullRequestId !== 'number') return undefined
  const st = s(j.status, 12).toLowerCase()
  const reviewers = (Array.isArray(j.reviewers) ? j.reviewers : []).map((r: J) => ({ id: s(r.uniqueName, 120).toLowerCase(), vote: Number(r.vote) || 0 }))
  return {
    author: s(j.createdBy?.uniqueName, 120).toLowerCase(), reviewers,
    row: {
      url: `${web}/pullrequest/${j.pullRequestId}`, number: j.pullRequestId, title: s(j.title), repo: s(`${j.repository?.project?.name ?? ''}/${j.repository?.name ?? ''}`, 200), author: s(j.createdBy?.displayName ?? j.createdBy?.uniqueName, 80), draft: !!j.isDraft,
      state: st === 'completed' ? 'merged' : st === 'abandoned' ? 'closed' : 'open', updatedAt: s(j.closedDate ?? j.creationDate, 40), createdAt: s(j.creationDate, 40), labels: (Array.isArray(j.labels) ? j.labels : []).map((l: J) => s(l.name, 60)).filter(Boolean),
      decision: reviewers.some((r: { vote: number }) => r.vote < 0) ? 'changes requested' : reviewers.some((r: { vote: number }) => r.vote > 0) ? 'approved' : '', checks: 'none', additions: 0, deletions: 0, reviewers: (Array.isArray(j.reviewers) ? j.reviewers : []).map((r: J) => s(r.displayName ?? r.uniqueName, 80)).filter(Boolean),
      mergeable: s(j.mergeStatus, 20).toLowerCase() === 'conflicts' ? 'conflicting' : '', host: 'azure',
    },
  }
}

export function teaRow(j: J, remote: Remote, state: StateFilter): { row: PrRow; author: string } | undefined {
  const url = s(j.url, 400)
  let u: URL
  try { u = new URL(url) } catch { return undefined }
  const n = Number(j.index)
  if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== remote.host || !Number.isInteger(n) || !u.pathname.toLowerCase().startsWith(`${remote.path.toLowerCase()}/pulls/`)) return undefined
  const st = s(j.state, 10).toLowerCase()
  const row: PrRow = {
    url, number: n, title: s(j.title), repo: remote.path.replace(/^\/+/, ''), author: s(j.author, 80), draft: WIP.test(s(j.title)), state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open',
    updatedAt: s(j.updated, 40), createdAt: s(j.created, 40), labels: [], decision: '', checks: 'none', additions: 0, deletions: 0, reviewers: [], mergeable: '', host: 'forgejo',
  }
  return state === 'all' || state === row.state ? { row, author: row.author.toLowerCase() } : undefined
}

/** The repositories the owner added whose origin is on this kind of host, once each. */
async function reposOf(ctx: Ctx, kind: 'azure' | 'forgejo'): Promise<{ path: string; remote: Remote }[]> {
  if (forgeOff(kind)) return []
  const out = new Map<string, { path: string; remote: Remote }>()
  for (const r of config(ctx).repos.filter((x) => x.vcs !== 'none' && !x.machineId?.startsWith('peer:'))) {
    const remote = await remoteOf(r.path)
    if (!remote || (r.forge ?? detectForge(remote)) !== kind) continue
    out.set(`${remote.host}${remote.path.toLowerCase()}`, { path: r.path, remote })
    if (out.size >= MAX_REPOS) break
  }
  return [...out.values()]
}

export async function azureLists(ctx: Ctx, state: StateFilter): Promise<Grouped> {
  const g = empty()
  try {
    const repos = await reposOf(ctx, 'azure')
    if (!repos.length) return g
    const me = s((JSON.parse(await az(['account', 'show', '--output', 'json', '--only-show-errors'], undefined, 20_000)) as J).user?.name, 120).toLowerCase()
    const status = { open: 'active', closed: 'abandoned', merged: 'completed', all: 'all' }[state]
    const seen = new Set<string>()
    for (const r of repos) {
      const rows = JSON.parse(await az(['repos', 'pr', 'list', '--status', status, '--top', '50', '--detect', 'true', '--output', 'json', '--only-show-errors'], r.path, 30_000).catch(() => '[]')) as J[]
      for (const x of (Array.isArray(rows) ? rows : []).map(azureRow)) {
        if (!x || seen.has(x.row.url)) continue
        seen.add(x.row.url)
        if (me && x.author === me) g.authored.push(x.row)
        else if (me && x.reviewers.some((v) => v.id === me && v.vote === 0)) g.review.push(x.row)
        else g.others.push(x.row)
      }
    }
  } catch { /* not installed or not signed in: no rows */ }
  return g
}

export async function forgejoLists(ctx: Ctx, state: StateFilter): Promise<Grouped> {
  const g = empty()
  try {
    const repos = await reposOf(ctx, 'forgejo')
    if (!repos.length) return g
    const logins = JSON.parse(await tea(['login', 'list', '--output', 'json'], undefined, 20_000).catch(() => '[]')) as J[]
    const seen = new Set<string>()
    for (const r of repos) {
      const me = (Array.isArray(logins) ? logins : []).map((l) => { try { return new URL(String(l.url)).hostname.toLowerCase() === r.remote.host ? s(l.user ?? l.username, 80).toLowerCase() : '' } catch { return '' } }).find(Boolean) ?? ''
      const rows = JSON.parse(await tea(['pulls', 'list', '--state', state === 'open' ? 'open' : state === 'closed' ? 'closed' : 'all', '--fields', 'index,title,state,head,url,author,created,updated', '--output', 'json', '--limit', '50'], r.path, 30_000).catch(() => '[]')) as J[]
      for (const x of (Array.isArray(rows) ? rows : []).map((j) => teaRow(j, r.remote, state))) {
        if (!x || seen.has(x.row.url)) continue
        seen.add(x.row.url)
        // tea lists no reviewers, so a review request cannot be told apart: mine are the authored ones, the rest are others
        ;(me && x.author === me ? g.authored : g.others).push(x.row)
      }
    }
  } catch { /* not installed or not signed in: no rows */ }
  return g
}
