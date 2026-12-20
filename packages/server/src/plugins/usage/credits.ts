import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { UsageResetCredits, UsageResetOutcome } from '@boathouse/protocol'
import { callJson, SourceError, type Fetch } from './quota.js'

const API = 'https://api.anthropic.com'
const GRANT_ID = /^[a-z0-9_-]{1,40}$/
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// ---- Claude: the `cedar_ember` block of the OAuth usage answer ----
const KINDS = {
  session: { label: '5-hour reset', description: 'Refills your 5-hour limit.' },
  weekly: { label: 'Weekly reset', description: 'Refills your weekly limit.' },
  fable: { label: 'Fable reset', description: "Refills your Fable allowance and gives back what Fable used on your weekly limit. It doesn't reset your whole week." },
  full: { label: 'Full reset', description: 'Refills your 5-hour and weekly limits.' },
} as const
type Kind = keyof typeof KINDS
interface Grant { id: string; left: number; endsAt?: number; kind: Kind }

/** An end time counts only when it is a complete ISO time in the future. */
const future = (v: unknown, now: number): number | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) && Date.parse(v) > now ? Date.parse(v) : undefined)
function grantOf(raw: unknown, now: number): Grant | undefined {
  if (!isObj(raw) || typeof raw.id !== 'string' || !GRANT_ID.test(raw.id) || !Number.isInteger(raw.resets_left) || (raw.resets_left as number) < 0) return undefined
  if (raw.paused || !raw.usable_now) return undefined
  const endsAt = raw.ends_at == null ? undefined : future(raw.ends_at, now)
  if (raw.ends_at != null && endsAt === undefined) return undefined
  const clears = Array.isArray(raw.clears) ? raw.clears : []
  const session = clears.includes('five_hour'), other = clears.some((c) => c !== 'five_hour')
  // Claude Code's own grouping: a grant that gives back weekly usage is a Fable reset, else its declared type, else what it clears.
  const kind: Kind = raw.gives_back_weekly ? 'fable' : raw.type === 'session' || raw.type === 'weekly' || raw.type === 'full' ? raw.type : session && !other ? 'session' : other && !session ? 'weekly' : 'full'
  return { id: raw.id, left: raw.resets_left as number, kind, ...(endsAt ? { endsAt } : {}) }
}
export function claudeCredits(block: unknown, now = Date.now()): UsageResetCredits | undefined {
  if (!isObj(block) || block.eligible !== true) return undefined
  const live = (Array.isArray(block.grants) ? block.grants : []).map((g) => grantOf(g, now)).filter((g): g is Grant => !!g)
  const next = live.find((g) => g.id === block.next_grant_id)
  const options = (Object.keys(KINDS) as Kind[]).flatMap((k) => {
    const gs = live.filter((g) => g.left > 0 && g.kind === k)
    return gs[0] ? [{ creditId: gs[0].id, ...KINDS[k], availableCount: gs.reduce((n, g) => n + g.left, 0), ...(gs[0].endsAt ? { expiresAt: gs[0].endsAt } : {}) }] : []
  })
  return { availableCount: next ? live.reduce((n, g) => n + g.left, 0) : 0, ...(next?.endsAt ? { nextExpiresAt: next.endsAt } : {}), ...(next ? { nextCreditId: next.id, options } : {}) }
}

/** Version in the user agent the usage endpoint expects (it can answer 429 to an unknown client). */
export const claudeVersion = (): string => '2.1.273'
export interface ClaudeAuth { token?: string; org?: string; /** Why there is no token, in words for the owner. */ why?: string }
/** The plan's sign-in as the CLI keeps it. On a Mac the login lives in the Keychain, which Tabs does not open: resets are unavailable there (the same limit T3 Code states). */
export function readClaudeAuth(configDir?: string, platform = process.platform): ClaudeAuth {
  if (platform === 'darwin') return { why: 'Claude resets are unavailable on macOS Keychain logins.' }
  const dir = configDir ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude')
  const json = (f: string): unknown => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return undefined } }
  const cred = json(path.join(dir, '.credentials.json'))
  const acct = json(configDir || process.env.CLAUDE_CONFIG_DIR ? path.join(dir, '.claude.json') : path.join(os.homedir(), '.claude.json'))
  const token = isObj(cred) && isObj(cred.claudeAiOauth) && typeof cred.claudeAiOauth.accessToken === 'string' ? cred.claudeAiOauth.accessToken.trim() : ''
  const org = isObj(acct) && isObj(acct.oauthAccount) && typeof acct.oauthAccount.organizationUuid === 'string' ? acct.oauthAccount.organizationUuid.trim() : ''
  return token ? { token, ...(org ? { org } : {}) } : { why: 'Sign in to Claude again to redeem resets.' }
}
const claudeHeaders = (token: string, version: string) => ({ authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': `claude-cli/${version} (external, cli)` })

export async function readClaudeCredits(f: Fetch, auth: ClaudeAuth, version: string): Promise<UsageResetCredits | undefined> {
  if (!auth.token) return undefined
  const r = await callJson(f, `${API}/api/oauth/usage?cedar_ember=1&skip_spend=1`, { headers: claudeHeaders(auth.token, version) })
  return claudeCredits(isObj(r) ? r.cedar_ember : undefined)
}

/** A failure the redemption can be retried after only with the same request id (the claim may or may not have landed). */
export class ResetError extends Error { constructor(msg: string, readonly settled: boolean) { super(msg) } }
const CLAIM = { reset: 'reset', not_limited: 'nothingToReset', already_used: 'alreadyRedeemed', ineligible: 'noCredit' } as const
export async function consumeClaudeCredit(f: Fetch, auth: ClaudeAuth, version: string, grantId: string, requestId: string): Promise<UsageResetOutcome> {
  if (!GRANT_ID.test(grantId) || !REQUEST_ID.test(requestId)) throw new ResetError('Claude returned a malformed reset credit.', true)
  if (!auth.token || !auth.org) throw new ResetError(auth.why ?? 'Sign in to Claude again to redeem resets.', true)
  let r: unknown
  try { r = await callJson(f, `${API}/api/organizations/${encodeURIComponent(auth.org)}/reset_rate_limits`, { method: 'POST', headers: claudeHeaders(auth.token, version), body: { program: 'cedar_ember', grant_id: grantId, request_id: requestId } }) }
  catch (e) {
    const m = e instanceof SourceError ? e.message : ''
    if (/HTTP 429/.test(m)) throw new ResetError('Claude is rate limiting resets. Try again soon.', true)
    if (/HTTP 40[13]/.test(m)) throw new ResetError('Sign in to Claude again to redeem resets.', true)
    throw new ResetError('Claude could not redeem the reset.', false)
  }
  const res = isObj(r) ? r.result : undefined
  if (res === 'cooldown') throw new ResetError('Claude resets are cooling down. Try again later.', true)
  if (typeof res === 'string' && res in CLAIM) return CLAIM[res as keyof typeof CLAIM]
  throw new ResetError('Claude could not confirm the reset. If you are still limited in a moment, try again.', false)
}

// ---- one redemption at a time per account, one idempotency key per attempt ----
const pending = new Map<string, string>()
const tails = new Map<string, Promise<unknown>>()
/** Serializes redemptions of one account. A retry after an unsettled failure (timeout) reuses the key, so the same credit cannot be spent twice. `key` seeds it (hub credits derive theirs). */
export function redeem<T>(account: string, consume: (key: string) => Promise<T>, settled: (e: unknown) => boolean = () => false, seed?: string): Promise<T> {
  const run = (tails.get(account) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const key = pending.get(account) ?? seed ?? crypto.randomUUID()
    pending.set(account, key)
    try { const r = await consume(key); pending.delete(account); return r }
    catch (e) { if (settled(e)) pending.delete(account); throw e }
  })
  tails.set(account, run)
  return run
}
/** A UUIDv5-shaped id from the account and credit: any client retrying the same credit sends the same request id. */
export function creditRequestId(accountId: string, creditId: string): string {
  const h = crypto.createHash('sha1').update('tabs-credit\0').update(`${accountId}:${creditId}`).digest()
  h[6] = (h[6]! & 0x0f) | 0x50; h[8] = (h[8]! & 0x3f) | 0x80
  const x = h.subarray(0, 16).toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}
