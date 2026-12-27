import { canHide } from '@boathouse/protocol/redact'
import type { Ctx } from '../../ctx.js'
import { botIdOf, type ToolDef, type TurnState, type Target, type VaultHooks } from '../../tools/types.js'
import { byName, fieldKey, fieldList, fieldsOf, hiddenOf, hintsOf, isTouchid, load, secrets, type VaultSecret } from './store.js'
import { verifyProof } from './touchid.js'

/** `{{vault:name}}` or `{{vault:name.field}}`. */
export const PLACEHOLDER = /\{\{vault:([a-z0-9_-]{1,40})(?:\.([a-z]{1,20}))?\}\}/g
/** vault_fill needs no listed tool for these kinds (a form is what they are for). */
const FILLABLE = new Set(['password', 'login', 'card', 'contact'])
const DEPTH = 6

const walk = (v: unknown, f: (s: string) => string, d = 0): unknown => {
  if (typeof v === 'string') return f(v)
  if (d >= DEPTH) return v
  if (Array.isArray(v)) return v.map((x) => walk(x, f, d + 1))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, f, d + 1)]))
  return v
}
/** secret name -> the fields asked for ('' = default). */
const refs = (v: unknown): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>()
  walk(v, (s) => (s.replace(PLACEHOLDER, (m, n: string, f?: string) => (out.set(n, (out.get(n) ?? new Set()).add(f ?? '')), m)), s))
  return out
}

/** Exact host or `*.example.com` (subdomains only). */
export const hostMatches = (host: string, sites: string[]): boolean => {
  const h = host.toLowerCase()
  return sites.some((s) => (s.startsWith('*.') ? h.endsWith(s.slice(1)) && h.length > s.length - 1 : h === s))
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** encodeURIComponent throws on half of a surrogate pair. */
const uri = (v: string): string => { try { return encodeURIComponent(v) } catch { return v } }
interface Swap { find: string | RegExp; ph: string }
/** Every form of `value`, longest first, with the placeholder that takes its place; none when hiding it would hide ordinary text (canHide).
 * One under 6 characters with a letter or digit in it ("abc", "482") is also part of words and numbers, so it matches only where no letter, digit or _ touches it. One of signs alone is hidden wherever it is, in "-p!@#$%" and in "!@#$%^&*()" too: from the text around it nobody can tell the password from a longer row of signs, and a shown password is worse than a changed row. */
function swapsOf(name: string, value: string, field?: string): Swap[] {
  if (!canHide(value)) return []
  const whole = value.length < 6 && /[\p{L}\p{N}]/u.test(value)
  const ph = `{{vault:${name}${field ? `.${field}` : ''}}}`
  const forms = new Set([value, uri(value), JSON.stringify(value).slice(1, -1), Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url')])
  return [...forms].filter(canHide).sort((a, b) => b.length - a.length)
    .map((f) => ({ find: whole ? new RegExp(`(?<![A-Za-z0-9_])${esc(f)}(?![A-Za-z0-9_])`, 'g') : f, ph }))
}
const swap = (text: string, swaps: Swap[]): string => swaps.reduce((s, x) => s.replaceAll(x.find, () => x.ph), text)
/** Replace every form of `value` in `text` with the placeholder. */
export const scrubValue = (text: string, name: string, value: string, field?: string): string => swap(text, swapsOf(name, value, field))

type Call = Parameters<VaultHooks['resolve']>[0]

/** Allowed sites: the owner's list, else a login's own url host (and its www. twin) so it can't be typed into a lookalike. */
export async function sitesOf(ctx: Ctx, s: VaultSecret): Promise<string[]> {
  if (s.sites.length || s.kind !== 'login' || s.source !== 'local' || !fieldList(s).includes('url')) return s.sites
  try {
    const h = new URL((await load(ctx, s)).url ?? '').hostname.toLowerCase()
    return h ? [...new Set([h, h.startsWith('www.') ? h.slice(4) : `www.${h}`])] : s.sites
  } catch { return s.sites }
}

export async function check(ctx: Ctx, s: VaultSecret, tool: string, agentId: string, host: string | undefined, hasSite: boolean): Promise<void> {
  const no = (why: string) => { throw new Error(`Secret '${s.name}' ${why}`) }
  if (s.agents.length && !s.agents.includes(agentId)) no('is not allowed for this Bot')
  if (!s.tools.includes(tool) && !(tool === 'vault_fill' && FILLABLE.has(s.kind))) no(`is not allowed for ${tool}`)
  const sites = await sitesOf(ctx, s)
  if (sites.length) {
    if (!hasSite) no(`is limited to certain sites, which ${tool} cannot check`)
    else if (!hostMatches(host!, sites)) no(`is not allowed for ${host}`)
  }
}

/** Every field in `f`, and for a secret with named fields its whole JSON too (`whole`: every field it has). The JSON is a secret only for the values in it, so with none to hide it is left alone: `{}` and `{"password":""}` are ordinary text. */
const fieldSwaps = (name: string, f: Record<string, string>, whole?: Record<string, string>): Swap[] =>
  [...(whole && Object.values(f).some(canHide) ? swapsOf(name, JSON.stringify(whole)) : []), ...Object.entries(f).flatMap(([k, v]) => swapsOf(name, v, whole ? k : undefined))]
/** Scrub every field of a secret, and its whole JSON blob, out of `text`. */
export const scrubFields = (text: string, name: string, f: Record<string, string>, structured: boolean): string => swap(text, fieldSwaps(name, f, structured ? f : undefined))

/**
 * What scrubAll looks for, per saved secret and in order. Kept until the database changes: scrubAll runs on every string a coding session stores or streams, and opening a full vault each time holds up the server's only thread.
 * SQLite's own change counters (this connection's, and the one other connections move) decide, so no write can be missed. After a change only new or changed secrets are opened again.
 */
function savedSwaps(ctx: Ctx): () => { key: string; op?: string; swaps: Swap[] }[] {
  let kept: { at: string; rows: ReturnType<ReturnType<typeof savedSwaps>> } | undefined
  let version: { get(): unknown } | undefined
  return () => {
    version ??= ctx.db.prepare("SELECT total_changes() || '-' || data_version FROM pragma_data_version").pluck()
    const at = version.get() as string
    if (kept?.at === at) return kept.rows
    const old = new Map(kept?.rows.map((r) => [r.key, r]))
    let keep = !ctx.db.inTransaction // a rollback takes rows back without counting as a change
    const rows = secrets(ctx).list().flatMap((s) => {
      const key = `${s.name} ${s.sealed}`
      if (s.source === 'op') return [{ key, op: s.name, swaps: [] }]
      const hit = old.get(key)
      if (hit) return [hit]
      try { const f = fieldsOf(ctx, s); return [{ key, swaps: fieldSwaps(s.name, hiddenOf(s.kind, f), s.fields ? f : undefined) }] } catch { keep = false; return [] } // unreadable for now (a locked Keychain): nothing to match, so ask again next time
    })
    kept = { at: keep ? at : '', rows }
    return rows
  }
}

export function makeHooks(ctx: Ctx): VaultHooks {
  // Values held only for the life of a call (keyed by its `used` array), so a delete or rotate mid-call cannot unmask the old value.
  const live = new WeakMap<string[], Map<string, Record<string, string>>>()
  // 1Password values are never stored; scrubAll can only hide them while a recent call has one in memory.
  // ponytail: 2 minute TTL instead of a call-end hook; a streamed echo after that is still hidden by the redactor's remembered values.
  const ops = new Map<string, { f: Record<string, string>; exp: number }>()
  const saved = savedSwaps(ctx)
  return {
    async resolve(call: Call) {
      const { t, def, turn, input } = call
      const want = refs(input)
      const none = { input, used: [] as string[], allows: () => true }
      // Not enabled for this Bot: placeholders stay literal text.
      if (!want.size || !ctx.plugins.idsFor(t.agent).includes('vault')) return none
      if (t.tAgentId !== t.agent.id && ctx.plugins.threadDriver(t.tAgentId)) throw new Error("Saved secrets can't be used in crew threads")
      let host: string | undefined
      const site = def.vault?.site
      if (site) { try { host = site(input).toLowerCase() } catch { throw new Error('Could not tell which site this call goes to') } }
      const picked: VaultSecret[] = []
      for (const [n, fs] of want) {
        const s = byName(ctx, n)
        if (!s) throw new Error(`Secret '${n}' does not exist`)
        await check(ctx, s, def.name, botIdOf(t), host, !!site)
        for (const f of fs) fieldKey(s, f)
        picked.push(s)
      }
      for (const s of picked) await approve(ctx, call, s, host)
      const values = new Map<string, Record<string, string>>()
      for (const s of picked) {
        const f = await load(ctx, s)
        values.set(s.name, f)
        if (s.source === 'op') ops.set(s.name, { f, exp: Date.now() + 120_000 })
      }
      const by = new Map(picked.map((s) => [s.name, s]))
      const out = walk(input, (str) => str.replace(PLACEHOLDER, (_m, n: string, f?: string) => values.get(n)![fieldKey(by.get(n)!, f)]!)) as Record<string, unknown>
      // A placeholder inside the URL's host part must not move the call to another site.
      if (site) { try { if (site(out).toLowerCase() !== host) throw 0 } catch { throw new Error('A secret may not be part of the site address') } }
      const now = Date.now()
      for (const s of picked) secrets(ctx).put({ ...s, lastUsedAt: now })
      const sites = (await Promise.all(picked.map((s) => sitesOf(ctx, s)))).filter((l) => l.length)
      const used = picked.map((s) => s.name)
      live.set(used, values)
      return { input: out, used, allows: (h) => sites.every((list) => hostMatches(h, list)) }
    },
    scrub(text, used) {
      let out = text
      for (const n of used) {
        const s = byName(ctx, n)
        let cur: Record<string, string> | undefined
        try { cur = s && s.source !== 'op' ? fieldsOf(ctx, s) : undefined } catch { /* unreadable: the live copy still scrubs */ }
        for (const f of [live.get(used)?.get(n), cur]) if (f) out = scrubFields(out, n, f, !!s?.fields)
      }
      return out
    },
    scrubAll(text) {
      const now = Date.now()
      return saved().reduce((out, r) => {
        if (!r.op) return swap(out, r.swaps)
        const o = ops.get(r.op)
        if (o && o.exp >= now) return scrubFields(out, r.op, o.f, false)
        ops.delete(r.op)
        return out
      }, text)
    },
  }
}

/** Owner approval (Touch ID for cards) per the secret's rules, then the `vault_use` audit row. `field` is set by vault_fill. */
export async function approve(ctx: Ctx, call: Pick<Call, 't' | 'def' | 'turn' | 'toolUseId' | 'toolEntryId' | 'signal' | 'source' | 'isChild'>, s: VaultSecret, host: string | undefined, field?: string): Promise<void> {
  const { t, def, turn } = call
  const touchid = isTouchid(s)
  const ask = !s.useWithoutAsking || turn.tainted || turn.chatPrior || call.isChild || touchid
  const strength = touchid ? 'touchid' : 'normal'
  let authorizedBy = 'standing'
  if (ask) {
    // In the summary, and early in it: a waiting card shows only that line, cut at its end, and the secret's name does not say which of two accounts this is.
    const who = s.kind === 'login' && s.fields?.includes('username') ? hintsOf(ctx).get(s.id) : ''
    const g = await ctx.gate.ask({
      t, surface: 'outbound', toolName: 'vault_use', toolUseId: call.toolUseId, toolEntryId: call.toolEntryId,
      input: { vault: s.name, tool: def.name, ...(host ? { host } : {}), ...(field ? { field } : {}) },
      summary: `${field ? `Fill ${field}${who && ` for ${who}`} from "${s.name}"` : `Use "${s.name}"${who && ` for ${who}`}`}${host ? ` on ${host}` : ` in ${def.name}`}`,
      detail: `Tool: ${def.name}\n${field ? `Field: ${field}\n` : ''}${who ? `Account: ${who}\n` : ''}${host ? `Site: ${host}\n` : ''}(the value is not shown)${turn.tainted ? '\nThis turn read untrusted content.' : ''}`,
      signal: call.signal, source: call.source, strict: true, title: 'Use a saved secret', strength,
      verify: (nonce, proof) => verifyProof(ctx, nonce, proof), card: { vault: { secret: s.name } }, secret: true,
    })
    if (!g.ok) throw new Error(g.reason)
    authorizedBy = g.authorizedBy
  }
  ctx.audit.log('vault_use', t.agent.id, { name: s.name, tool: def.name, ...(host ? { host } : {}), ...(field ? { field } : {}), authorizedBy, strength })
}
