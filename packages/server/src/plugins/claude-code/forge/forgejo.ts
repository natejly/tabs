import { forgejoApi, FORGEJO_API } from './forgejoapi.js'
import { apiRule, cliFor, createLine, errText, firstLine, isMissing, sub2 } from './cli.js'
import type { Forge, PrLookup, RuleResult } from './types.js'

/** The only tea invocations the server can make. The change request is found by filtering the repo's list locally, so no URL, number or branch ever reaches argv. */
export const tea = cliFor('tea', [
  ['--version'], ['login', 'list', '--output', 'json'],
  ['pulls', 'list', '--state', 'open', '--fields', 'index,title', '--output', 'json', '--limit', '40'],
  ['pulls', 'list', '--state', 'all', '--fields', 'index,state,head,url,title', '--output', 'json', '--limit', '100'],
  ['pulls', 'list', '--state', 'all', '--fields', 'index,state,head,url,title,mergeable,comments', '--output', 'json', '--limit', '100'],
  ['pulls', 'merge', (a) => /^\d{1,9}$/.test(a), '--style', (a) => ['merge', 'rebase', 'squash'].includes(a)],
  ['pulls', 'approve', (a) => /^\d{1,9}$/.test(a)], ['pulls', 'reject', (a) => /^\d{1,9}$/.test(a), (a) => a.length > 0 && a.length <= 20_000],
  ['pulls', 'edit', (a) => /^\d{1,9}$/.test(a), '--title', (a) => a.length > 0 && a.length <= 1000], ['pulls', 'edit', (a) => /^\d{1,9}$/.test(a), '--description', (a) => a.length <= 20_000],
  ['comment', (a) => /^\d{1,9}$/.test(a), (a) => a.length > 0 && a.length <= 20_000],
  ['pulls', 'list', '--state', (a) => ['open', 'closed', 'all'].includes(a), '--fields', 'index,title,state,head,url,author,created,updated', '--output', 'json', '--limit', '50'],
  ...FORGEJO_API,
], {})

interface TeaPr { index?: string | number; state?: string; head?: string; url?: string; title?: string; mergeable?: string | boolean; comments?: string | number }
const WIP = /^\s*(\[wip\]|wip:|draft:|\[draft\])/i

/** Pick the change request a ref means (URL, number, or branch) from tea's list. Newest first as tea prints; the first match wins. */
export function pickTeaPr(list: TeaPr[], ref0: string, remote?: { host: string; path: string }): TeaPr | undefined {
  // only this repo's own pull requests: a fork's PR with the same head name is another repo's
  if (remote) list = list.filter((p) => { try { const u = new URL(String(p.url)); return u.hostname.toLowerCase() === remote.host && u.pathname.toLowerCase().startsWith(`${remote.path.toLowerCase()}/pulls/`) } catch { return false } })
  const num = /^\d{1,9}$/.test(ref0) ? ref0 : /\/pulls\/(\d{1,9})(?:[/?#]|$)/.exec(ref0)?.[1]
  if (num) return list.find((p) => String(p.index) === num)
  const url = /^https?:\/\//i.test(ref0) ? undefined : ref0
  return url ? list.find((p) => p.head === url) : undefined
}

const api = forgejoApi(tea, (ref0, remote) => num(ref0, remote))

export const forgejo: Forge = {
  kind: 'forgejo', label: 'Forgejo / Gitea', cli: 'tea', noun: 'pull request',
  async problem(remote) {
    try { await tea(['--version']) } catch (e) { return isMissing(e) ? 'tea is not installed. Install it with: brew install tea' : 'tea could not be run' }
    const h = remote?.host
    const add = `Sign in with: tea login add${h ? ` --url https://${h}` : ''}`
    try {
      const logins = JSON.parse(await tea(['login', 'list', '--output', 'json'])) as { url?: string }[]
      const hosts = (Array.isArray(logins) ? logins : []).map((l) => { try { return new URL(String(l.url)).hostname.toLowerCase() } catch { return '' } })
      if (h ? !hosts.includes(h) : !hosts.length) return `tea has no login for ${h ?? 'any server'}. ${add}`
    } catch { return `tea is not signed in${h ? ` to ${h}` : ''}. ${add}` }
  },
  async list(cwd) { const j = JSON.parse(await tea(['pulls', 'list', '--state', 'open', '--fields', 'index,title', '--output', 'json', '--limit', '40'], cwd)) as TeaPr[]; return (Array.isArray(j) ? j : []).flatMap((x) => (/^\d{1,9}$/.test(String(x.index)) ? [{ number: Number(x.index), title: String(x.title ?? '') }] : [])) },
  async view(ref0, cwd, remote): Promise<PrLookup> {
    if (/^https?:\/\//i.test(ref0)) { try { if (!remote || new URL(ref0).hostname.toLowerCase() !== remote.host) return { ok: false, missing: false, why: 'that link is for a different server' } } catch { return { ok: false, missing: false, why: 'that is not a valid link' } } }
    try {
      const list = JSON.parse(await tea(['pulls', 'list', '--state', 'all', '--fields', 'index,state,head,url,title', '--output', 'json', '--limit', '100'], cwd, 30_000)) as TeaPr[]
      const p = Array.isArray(list) ? pickTeaPr(list, ref0, remote) : undefined
      // ponytail: only the newest 100 pull requests are searched; page through when a repo needs more.
      if (!p) return Array.isArray(list) && list.length >= 100 ? { ok: false, missing: false, why: 'the newest 100 pull requests were searched and it was not among them' } : { ok: false, missing: true, why: 'not found' }
      const n = Number(p.index)
      if (typeof p.url !== 'string' || !Number.isInteger(n)) return { ok: false, missing: false, why: 'tea returned something unexpected' }
      const st = String(p.state).toLowerCase()
      return { ok: true, pr: { url: p.url, number: n, state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open', draft: WIP.test(String(p.title ?? '')), head: p.head, checks: 'unknown' } }
    } catch (e) {
      if (isMissing(e)) return { ok: false, missing: false, why: 'tea is not installed' }
      return { ok: false, missing: false, why: firstLine(errText(e), 'tea failed') }
    }
  },
  async read(ref0, cwd, remote) {
    if (/^https?:\/\//i.test(ref0)) { try { if (!remote || new URL(ref0).hostname.toLowerCase() !== remote.host) return { ok: false, why: 'that link is for a different server' } } catch { return { ok: false, why: 'that is not a valid link' } } }
    try {
      const list = JSON.parse(await tea(['pulls', 'list', '--state', 'all', '--fields', 'index,state,head,url,title,mergeable,comments', '--output', 'json', '--limit', '100'], cwd, 30_000)) as TeaPr[]
      const p = Array.isArray(list) ? pickTeaPr(list, ref0, remote) : undefined
      const n = Number(p?.index)
      if (!p || typeof p.url !== 'string' || !Number.isInteger(n)) return { ok: false, why: 'not found among the newest 100 pull requests' }
      const st = String(p.state).toLowerCase()
      // ponytail: tea lists no review or CI state, so reviews stay 0 and checks unknown; comments is the count tea prints.
      return { ok: true, read: { view: { url: p.url, number: n, state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open', draft: WIP.test(String(p.title ?? '')), head: p.head, checks: 'unknown' }, ...(p.title ? { title: p.title } : {}), conflict: String(p.mergeable).toLowerCase() === 'false', comments: Number(p.comments) || 0, reviews: 0, lines: [] } }
    } catch (e) { return { ok: false, why: isMissing(e) ? 'tea is not installed' : firstLine(errText(e), 'tea failed') } }
  },
  review: api.review,
  ci: api.ci,
  act: {
    async merge(ref0, o, cwd, remote) { await tea(['pulls', 'merge', num(ref0, remote), '--style', o.method ?? 'merge'], cwd, 60_000) },
    async review(ref0, verdict, cwd, remote) { const n = num(ref0, remote); if (verdict === 'approve') await tea(['pulls', 'approve', n], cwd, 30_000); else await tea(['pulls', 'reject', n, 'Changes requested'], cwd, 30_000) },
    async update(ref0, o, cwd, remote) { const n = num(ref0, remote); if (o.title) await tea(['pulls', 'edit', n, '--title', o.title], cwd, 30_000); if (o.body !== undefined) await tea(['pulls', 'edit', n, '--description', o.body], cwd, 30_000) },
  },
  async comment(ref0, body, cwd, remote) {
    const n = /^\d{1,9}$/.test(ref0) ? ref0 : /\/pulls\/(\d{1,9})(?:[/?#]|$)/.exec(ref0)?.[1]
    if (!n) throw new Error('that is not a pull request number or link')
    if (/^https?:\/\//i.test(ref0) && (!remote || new URL(ref0).hostname.toLowerCase() !== remote.host)) throw new Error('that link is for a different server')
    await tea(['comment', n, body], cwd, 30_000)
  },
  claim: /https:\/\/[a-z0-9.-]+(?::\d+)?\/[\w.-]+\/[\w.-]+\/pulls\/\d+/gi,
  create: { cmd: ['tea', 'pulls', 'create'], flags: { '--base': 'base', '--head': 'head', '--title': 'text', '--description': 'text' } },
  contract: (base, branch) => `\`${createLine(['tea', 'pulls', 'create'], [['--base', base], ['--head', branch], ['--title', "'<short title>'"], ['--description', "'<summary>'"]])}\``,
  rule: teaRule,
}

/** A pull request number from a number or a link on this repo's server. */
const num = (ref0: string, remote?: { host: string }): string => {
  const n = /^\d{1,9}$/.test(ref0) ? ref0 : /\/pulls\/(\d{1,9})(?:[/?#]|$)/.exec(ref0)?.[1]
  if (!n) throw new Error('that is not a pull request number or link')
  if (/^https?:\/\//i.test(ref0) && (!remote || new URL(ref0).hostname.toLowerCase() !== remote.host)) throw new Error('that link is for a different server')
  return n
}
const TEA_READ_ONLY = ['list', 'ls', 'search', 'view']
/** Same classes as ghRule, stricter on admin surface. Reads allow; merge, approve, logins, secrets and variables, releases, webhooks, branch protection and cleanup ask (outward); creating is gray (only the start approval skips the card). */
function teaRule(a: string[]): RuleResult | undefined {
  const ask = (why: string): RuleResult => ({ r: 'ask', why, out: true })
  const [grp, act, odd] = sub2(a)
  if (!grp) return ask('tea with a flag before the subcommand')
  const pr = ['pulls', 'pull', 'pr', 'prs'].includes(grp)
  if (grp === 'api') return apiRule('tea', a.slice(1))
  if (odd) return ask('tea with an unknown flag before the subcommand')
  if (pr && (['list', 'ls'].includes(act ?? '') || /^\d+$/.test(act ?? ''))) return { r: 'allow', why: `tea ${grp} ${act}` }
  if (['issues', 'issue', 'i'].includes(grp) && (['list', 'ls'].includes(act ?? '') || /^\d+$/.test(act ?? ''))) return { r: 'allow', why: `tea ${grp} ${act}` }
  const admin = ['login', 'logins', 'logout', 'release', 'releases', 'r', 'webhooks', 'webhook', 'admin', 'whoami', 'actions', 'open'].includes(grp)
  const listable = ['branches', 'branch', 'b', 'repos', 'repo', 'organizations', 'org', 'orgs', 'labels', 'milestones', 'times', 'notifications'].includes(grp)
  if (admin || (listable && !TEA_READ_ONLY.includes(act ?? '')) || (pr && ['merge', 'm', 'approve', 'lgtm', 'a', 'reject', 'review', 'clean'].includes(act ?? ''))) return ask(`tea ${grp} ${act ?? ''} is outward-facing`.trim())
  if (listable) return { r: 'allow', why: `tea ${grp} ${act}` }
  return { r: 'gray', why: `tea ${grp} ${act ?? ''}`.trim() }
}
