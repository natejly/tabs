import type { Ctx } from '../../ctx.js'
import type { ToolDef, TurnState, Target, VaultHooks } from '../../tools/types.js'
import { byName, isTouchid, secrets, valueOf, type VaultSecret } from './store.js'
import { verifyProof } from './touchid.js'

export const PLACEHOLDER = /\{\{vault:([a-z0-9_-]{1,40})\}\}/g
const DEPTH = 6

const walk = (v: unknown, f: (s: string) => string, d = 0): unknown => {
  if (typeof v === 'string') return f(v)
  if (d >= DEPTH) return v
  if (Array.isArray(v)) return v.map((x) => walk(x, f, d + 1))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, f, d + 1)]))
  return v
}
const names = (v: unknown): string[] => {
  const out = new Set<string>()
  walk(v, (s) => (s.replace(PLACEHOLDER, (_m, n: string) => (out.add(n), _m)), s))
  return [...out]
}

/** Exact host or `*.example.com` (subdomains only). */
export const hostMatches = (host: string, sites: string[]): boolean => {
  const h = host.toLowerCase()
  return sites.some((s) => (s.startsWith('*.') ? h.endsWith(s.slice(1)) && h.length > s.length - 1 : h === s))
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Replace every form of `value` in `text` with the placeholder. Values under 6 characters only match as whole tokens. */
export function scrubValue(text: string, name: string, value: string): string {
  const ph = `{{vault:${name}}}`
  const forms = new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1), Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url')])
  let out = text
  for (const f of [...forms].filter(Boolean).sort((a, b) => b.length - a.length)) {
    out = value.length < 6 ? out.replace(new RegExp(`(?<![A-Za-z0-9_])${esc(f)}(?![A-Za-z0-9_])`, 'g'), () => ph) : out.split(f).join(ph)
  }
  return out
}

type Call = Parameters<VaultHooks['resolve']>[0]

function check(ctx: Ctx, s: VaultSecret, tool: string, agentId: string, host: string | undefined, hasSite: boolean): void {
  const no = (why: string) => { throw new Error(`Secret '${s.name}' ${why}`) }
  if (s.agents.length && !s.agents.includes(agentId)) no('is not allowed for this Bot')
  if (!s.tools.includes(tool)) no(`is not allowed for ${tool}`)
  if (s.sites.length) {
    if (!hasSite) no(`is limited to certain sites, which ${tool} cannot check`)
    else if (!hostMatches(host!, s.sites)) no(`is not allowed for ${host}`)
  }
}

export function makeHooks(ctx: Ctx): VaultHooks {
  // Values held only for the life of a call (keyed by its `used` array), so a delete or rotate mid-call cannot unmask the old value.
  const live = new WeakMap<string[], Map<string, string>>()
  return {
    async resolve(call: Call) {
      const { t, def, turn, input } = call
      const want = names(input)
      const none = { input, used: [] as string[], allows: () => true }
      // Not enabled for this Bot: placeholders stay literal text.
      if (!want.length || !ctx.plugins.idsFor(t.agent).includes('vault')) return none
      if (t.tAgentId !== t.agent.id && ctx.plugins.threadDriver(t.tAgentId)) throw new Error("Saved secrets can't be used in crew threads")
      let host: string | undefined
      const site = def.vault?.site
      if (site) { try { host = site(input).toLowerCase() } catch { throw new Error('Could not tell which site this call goes to') } }
      const picked = want.map((n) => {
        const s = byName(ctx, n)
        if (!s) throw new Error(`Secret '${n}' does not exist`)
        check(ctx, s, def.name, t.tAgentId, host, !!site)
        return s
      })
      for (const s of picked) await approve(ctx, call, s, host)
      const values = new Map(picked.map((s) => [s.name, valueOf(ctx, s)]))
      const out = walk(input, (str) => str.replace(PLACEHOLDER, (m, n: string) => values.get(n) ?? m)) as Record<string, unknown>
      // A placeholder inside the URL's host part must not move the call to another site.
      if (site) { try { if (site(out).toLowerCase() !== host) throw 0 } catch { throw new Error('A secret may not be part of the site address') } }
      const now = Date.now()
      for (const s of picked) secrets(ctx).put({ ...s, lastUsedAt: now })
      const sites = picked.flatMap((s) => (s.sites.length ? [s.sites] : []))
      const used = picked.map((s) => s.name)
      live.set(used, values)
      return { input: out, used, allows: (h) => sites.every((list) => hostMatches(h, list)) }
    },
    scrub(text, used) {
      let out = text
      for (const n of used) {
        const s = byName(ctx, n)
        for (const v of new Set([live.get(used)?.get(n), s && valueOf(ctx, s)])) if (v) out = scrubValue(out, n, v)
      }
      return out
    },
    scrubAll(text) {
      let out = text
      for (const s of secrets(ctx).list()) { try { out = scrubValue(out, s.name, valueOf(ctx, s)) } catch { /* unreadable secret: nothing to match */ } }
      return out
    },
  }
}

async function approve(ctx: Ctx, call: Call, s: VaultSecret, host: string | undefined): Promise<void> {
  const { t, def, turn } = call
  const touchid = isTouchid(s)
  const ask = !s.useWithoutAsking || turn.tainted || call.isChild || touchid
  const strength = touchid ? 'touchid' : 'normal'
  let authorizedBy = 'standing'
  if (ask) {
    const g = await ctx.approvals.gate({
      t, surface: 'outbound', toolName: 'vault_use', toolUseId: call.toolUseId, toolEntryId: call.toolEntryId,
      input: { vault: s.name, tool: def.name, ...(host ? { host } : {}) },
      summary: `Use "${s.name}"${host ? ` on ${host}` : ` in ${def.name}`}`,
      detail: `Tool: ${def.name}\n${host ? `Site: ${host}\n` : ''}(the value is not shown)${turn.tainted ? '\nThis turn read untrusted content.' : ''}`,
      signal: call.signal, source: call.source, strict: true, title: 'Use a saved secret', strength,
      verify: (nonce, proof) => verifyProof(ctx, nonce, proof), card: { vault: { secret: s.name } },
    })
    if (!g.ok) throw new Error(g.reason)
    authorizedBy = g.authorizedBy
  }
  ctx.audit.log('vault_use', t.agent.id, { name: s.name, tool: def.name, ...(host ? { host } : {}), authorizedBy, strength })
}
