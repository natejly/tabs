import { cliFor, createLine, errText, firstLine, isMissing, sub2 } from './cli.js'
import type { Forge, PrLookup, RuleResult } from './types.js'

/** The only tea invocations the server can make. The change request is found by filtering the repo's list locally, so no URL, number or branch ever reaches argv. */
export const tea = cliFor('tea', [
  ['--version'], ['login', 'list', '--output', 'json'],
  ['pulls', 'list', '--state', 'all', '--fields', 'index,state,head,url,title', '--output', 'json', '--limit', '100'],
], {})

interface TeaPr { index?: string | number; state?: string; head?: string; url?: string; title?: string }
const WIP = /^\s*(\[wip\]|wip:|draft:|\[draft\])/i

/** Pick the change request a ref means (URL, number, or branch) from tea's list. Newest first as tea prints; the first match wins. */
export function pickTeaPr(list: TeaPr[], ref0: string): TeaPr | undefined {
  const num = /^\d{1,9}$/.test(ref0) ? ref0 : /\/pulls\/(\d{1,9})(?:[/?#]|$)/.exec(ref0)?.[1]
  if (num) return list.find((p) => String(p.index) === num)
  const url = /^https?:\/\//i.test(ref0) ? undefined : ref0
  return url ? list.find((p) => p.head === url) : undefined
}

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
  async view(ref0, cwd, remote): Promise<PrLookup> {
    if (/^https?:\/\//i.test(ref0)) { try { if (!remote || new URL(ref0).hostname.toLowerCase() !== remote.host) return { ok: false, missing: false, why: 'that link is for a different server' } } catch { return { ok: false, missing: false, why: 'that is not a valid link' } } }
    try {
      const list = JSON.parse(await tea(['pulls', 'list', '--state', 'all', '--fields', 'index,state,head,url,title', '--output', 'json', '--limit', '100'], cwd, 30_000)) as TeaPr[]
      const p = Array.isArray(list) ? pickTeaPr(list, ref0) : undefined
      // ponytail: only the newest 100 pull requests are searched; page through when a repo needs more.
      if (!p) return { ok: false, missing: true, why: 'not found' }
      const n = Number(p.index)
      if (typeof p.url !== 'string' || !Number.isInteger(n)) return { ok: false, missing: false, why: 'tea returned something unexpected' }
      const st = String(p.state).toLowerCase()
      return { ok: true, pr: { url: p.url, number: n, state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open', draft: WIP.test(String(p.title ?? '')), head: p.head, checks: 'none' } }
    } catch (e) {
      if (isMissing(e)) return { ok: false, missing: false, why: 'tea is not installed' }
      return { ok: false, missing: false, why: firstLine(errText(e), 'tea failed') }
    }
  },
  claim: /https:\/\/[a-z0-9.-]+(?::\d+)?\/[\w.-]+\/[\w.-]+\/pulls\/\d+/gi,
  create: { cmd: ['tea', 'pulls', 'create'], flags: { '--base': 'base', '--head': 'head', '--title': 'text', '--description': 'text' } },
  contract: (base, branch) => `\`${createLine(['tea', 'pulls', 'create'], [['--base', base], ['--head', branch], ['--title', "'<short title>'"], ['--description', "'<summary>'"]])}\``,
  rule: teaRule,
}

/** Same classes as ghRule. Creating is gray: it runs unasked only through the owner's start approval. */
function teaRule(a: string[]): RuleResult | undefined {
  const [grp, act] = sub2(a)
  if (!grp) return { r: 'gray', why: 'tea with a leading flag' }
  const pr = ['pulls', 'pull', 'pr', 'prs'].includes(grp)
  if (grp === 'api') return a.some((x, n) => /^(-X|--method)$/.test(x) && !/^get$/i.test(a[n + 1] ?? '') || /^(-f|-F|--field|--raw-field|--input)$/.test(x)) ? { r: 'ask', why: 'tea api write', out: true } : { r: 'allow', why: 'tea api GET' }
  if (pr && (['list', 'ls'].includes(act ?? '') || /^\d+$/.test(act ?? ''))) return { r: 'allow', why: `tea ${grp} ${act}` }
  if (['issues', 'issue', 'i'].includes(grp) && (['list', 'ls'].includes(act ?? '') || /^\d+$/.test(act ?? ''))) return { r: 'allow', why: `tea ${grp} ${act}` }
  if (['login', 'logins', 'release', 'releases', 'r', 'webhooks', 'webhook', 'admin', 'whoami'].includes(grp) || (pr && ['merge', 'm', 'approve', 'lgtm', 'a', 'reject', 'review'].includes(act ?? ''))) return { r: 'ask', why: `tea ${grp} ${act ?? ''} is outward-facing`.trim(), out: true }
  return { r: 'gray', why: `tea ${grp} ${act ?? ''}`.trim() }
}
