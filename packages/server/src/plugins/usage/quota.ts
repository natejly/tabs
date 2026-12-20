import type { PlanWindow, UsageResetCredits } from '@boathouse/protocol'
import { parseRateLimits } from '../codex-cli/usage.js'

/** An outside source's failure in words that never carry a token, a URL or a response body. */
export class SourceError extends Error {}
export type Fetch = typeof fetch
const MAX_BODY = 1024 * 1024

/** Method and parsed JSON of one bounded request: no redirects, 15 s, 1 MiB. Errors say only the HTTP status or the failure kind. */
export async function callJson(f: Fetch, url: string, o: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<unknown> {
  let res: Response
  try {
    res = await f(url, { method: o.method ?? 'GET', headers: { accept: 'application/json', ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...o.headers }, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}), redirect: 'error', signal: AbortSignal.timeout(15_000) })
  } catch (e) {
    const name = (e as { name?: string })?.name
    throw new SourceError(name === 'TimeoutError' ? 'It did not answer within 15 seconds.' : /redirect/i.test(String((e as Error)?.message)) ? 'It redirected, and Tabs does not follow redirects.' : 'It could not be reached.')
  }
  if (!res.ok) throw new SourceError(`It answered with HTTP ${res.status}.`)
  const reader = res.body?.getReader()
  const chunks: Uint8Array[] = []
  let n = 0
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > MAX_BODY) { void reader.cancel(); throw new SourceError('Its answer is larger than 1 MiB.') }
    chunks.push(value)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new SourceError('It did not answer with JSON.') }
}

// ---- HTTP quota source ----
export interface QuotaAccount { id: string; label: string; /** `providerInstanceId` of the response: an engine account to bind the windows to. */ instance?: string; windows: PlanWindow[] }
const KINDS = ['session', 'weekly', 'monthly', 'other']
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, what: string, max = 200): string => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new SourceError(`The answer is not in the quota format: ${what} must be a short text.`); return v.trim() }

/**
 * The quota format: `{ version: 1, accounts: [{ id, label, providerInstanceId?, windows: [{ id, kind: session|weekly|monthly|other, label, usedPercent 0-100, resetsAt? (ISO time) }] }] }`.
 * Extra fields are ignored; a missing or wrong one fails the whole answer, so a half-read source is never shown as complete.
 */
export function parseHttpQuota(body: unknown): QuotaAccount[] {
  if (!isObj(body) || body.version !== 1 || !Array.isArray(body.accounts)) throw new SourceError('The answer is not in the quota format: it needs version 1 and an accounts list.')
  if (body.accounts.length > 200) throw new SourceError('The answer lists more than 200 accounts.')
  return body.accounts.map((a): QuotaAccount => {
    if (!isObj(a) || !Array.isArray(a.windows) || a.windows.length > 20) throw new SourceError('The answer is not in the quota format: each account needs a windows list.')
    const seen = new Set<string>()
    const windows = a.windows.map((w): PlanWindow => {
      if (!isObj(w) || typeof w.usedPercent !== 'number' || !(w.usedPercent >= 0 && w.usedPercent <= 100)) throw new SourceError('The answer is not in the quota format: usedPercent must be 0 to 100.')
      const id = str(w.id, 'a window id', 80)
      if (seen.has(id)) throw new SourceError('The answer is not in the quota format: two windows share an id.')
      seen.add(id)
      if (!KINDS.includes(w.kind as string)) throw new SourceError('The answer is not in the quota format: a window kind must be session, weekly, monthly or other.')
      const at = w.resetsAt === undefined ? NaN : Date.parse(str(w.resetsAt, 'resetsAt', 40))
      if (w.resetsAt !== undefined && Number.isNaN(at)) throw new SourceError('The answer is not in the quota format: resetsAt must be an ISO time.')
      return { kind: id, label: str(w.label, 'a window label', 80), percent: w.usedPercent, ...(at > 0 ? { resetsAt: at } : {}) }
    })
    const instance = a.providerInstanceId === undefined ? undefined : str(a.providerInstanceId, 'providerInstanceId', 80)
    return { id: str(a.id, 'an account id', 120), label: str(a.label, 'an account label'), ...(instance ? { instance } : {}), windows }
  })
}
export const readHttpSource = async (f: Fetch, url: string, token?: string): Promise<QuotaAccount[]> => parseHttpQuota(await callJson(f, url, { headers: token ? { authorization: `Bearer ${token}` } : {} }))

// ---- CLIProxyAPI-style hub ----
export interface HubAccount { id: string; provider: 'codex' | 'claude' | 'grok'; email?: string; plan?: string; windows: PlanWindow[]; credits?: UsageResetCredits; error?: string }
const CODEX_BASE = 'https://chatgpt.com/backend-api/wham'
const GROK_USAGE = 'https://cli-chat-proxy.grok.com/v1/billing?format=credits'
const pct = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : undefined)
const at = (s: unknown): number | undefined => { const t = typeof s === 'string' ? Date.parse(s) : NaN; return t > 0 ? t : undefined }

/** The management URL of a hub; users paste the web panel's address, which ends in management.html. */
export function managementUrl(base: string, path: string): string {
  const u = new URL(base)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new SourceError('The hub address must start with http:// or https://.')
  u.pathname = u.pathname.replace(/(\/management\.html)?\/?$/i, '/')
  u.search = ''
  return new URL(`v0/management/${path}`, u).toString()
}
const mgmt = (f: Fetch, hub: { url: string; key: string }, path: string, body?: unknown) => callJson(f, managementUrl(hub.url, path), { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${hub.key}` }, ...(body === undefined ? {} : { body }) })

interface AuthFile { id: string; auth_index: string; provider: string; email?: string; disabled?: boolean; id_token?: { chatgpt_account_id?: string; chatgpt_plan_type?: string; plan_type?: string } }
const authFiles = (v: unknown): AuthFile[] => (isObj(v) && Array.isArray(v.files) ? v.files.filter((x): x is AuthFile => isObj(x) && typeof x.id === 'string' && typeof x.auth_index === 'string' && typeof x.provider === 'string') : [])

/** The hub proxies a provider call with the account's own token (`$TOKEN$`); the answer is `{ status_code, body }` where body is the provider's JSON as text. */
async function viaHub(f: Fetch, hub: { url: string; key: string }, a: AuthFile, header: Record<string, string>, url: string, data?: unknown): Promise<unknown> {
  const r = await mgmt(f, hub, 'api-call', { auth_index: a.auth_index, method: data === undefined ? 'GET' : 'POST', url, header, ...(data === undefined ? {} : { data: JSON.stringify(data) }) })
  if (!isObj(r) || typeof r.status_code !== 'number' || typeof r.body !== 'string') throw new SourceError('The hub answered with something Tabs does not know.')
  if (r.status_code < 200 || r.status_code >= 300) throw new SourceError(`The provider refused the hub request (HTTP ${r.status_code}).`)
  try { return JSON.parse(r.body) } catch { throw new SourceError('The provider did not answer with JSON.') }
}

const codexWin = (w: unknown) => (isObj(w) && typeof w.used_percent === 'number' ? { usedPercent: w.used_percent, windowDurationMins: typeof w.limit_window_seconds === 'number' ? w.limit_window_seconds / 60 : null, resetsAt: typeof w.reset_at === 'number' ? w.reset_at : null } : null)
async function readCodex(f: Fetch, hub: { url: string; key: string }, a: AuthFile, now: number): Promise<Omit<HubAccount, 'id' | 'provider'>> {
  const header = { Authorization: 'Bearer $TOKEN$', 'Content-Type': 'application/json', 'OpenAI-Beta': 'codex-1', Originator: 'Codex Desktop', ...(a.id_token?.chatgpt_account_id ? { 'Chatgpt-Account-Id': a.id_token.chatgpt_account_id } : {}) }
  const usage = await viaHub(f, hub, a, header, `${CODEX_BASE}/usage`)
  const rl = isObj(usage) && isObj(usage.rate_limit) ? usage.rate_limit : {}
  // Credits are optional: a hub that cannot list them must not hide the bars.
  const credits = await Promise.race([viaHub(f, hub, a, header, `${CODEX_BASE}/rate-limit-reset-credits`), new Promise<never>((_, no) => setTimeout(no, 2000))]).then((c) => {
    const live = (isObj(c) && Array.isArray(c.credits) ? c.credits : []).filter((x) => isObj(x) && x.reset_type === 'codex_rate_limits' && x.status === 'available' && (at(x.expires_at) ?? 0) > now && typeof x.id === 'string').sort((x, y) => at(x.expires_at)! - at(y.expires_at)!)
    return { availableCount: live.length, ...(live[0] ? { nextCreditId: live[0].id as string, nextExpiresAt: at(live[0].expires_at) } : {}) } as UsageResetCredits
  }, () => undefined)
  const plan = isObj(usage) && typeof usage.plan_type === 'string' ? usage.plan_type : a.id_token?.chatgpt_plan_type ?? a.id_token?.plan_type
  return { ...(a.email ? { email: a.email } : {}), ...(plan ? { plan } : {}), windows: parseRateLimits({ primary: codexWin(rl.primary_window), secondary: codexWin(rl.secondary_window) }, now), ...(credits ? { credits } : {}) }
}
async function readClaude(f: Fetch, hub: { url: string; key: string }, a: AuthFile): Promise<Omit<HubAccount, 'id' | 'provider'>> {
  const u = await viaHub(f, hub, a, { Authorization: 'Bearer $TOKEN$', 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'claude-code/2.1.273' }, 'https://api.anthropic.com/api/oauth/usage')
  const windows = ([['five_hour', '5-hour'], ['seven_day', 'Weekly']] as const).flatMap(([k, label]): PlanWindow[] => {
    const w = isObj(u) ? u[k] : undefined
    const p = isObj(w) ? pct(w.utilization) : undefined
    return p === undefined ? [] : [{ kind: k, label, percent: p, ...(at((w as Record<string, unknown>).resets_at) ? { resetsAt: at((w as Record<string, unknown>).resets_at) } : {}) }]
  })
  return { ...(a.email ? { email: a.email } : {}), plan: 'Claude Subscription', windows }
}
async function readGrok(f: Fetch, hub: { url: string; key: string }, a: AuthFile): Promise<Omit<HubAccount, 'id' | 'provider'>> {
  const u = await viaHub(f, hub, a, { Authorization: 'Bearer $TOKEN$', 'x-xai-token-auth': 'xai-grok-cli', 'x-grok-client-version': '1.0.77', 'User-Agent': 'grok-cli/1.0.77' }, GROK_USAGE)
  const c = isObj(u) && isObj(u.config) ? u.config : {}
  const period = isObj(c.currentPeriod) ? c.currentPeriod : {}
  const type = typeof period.type === 'string' ? period.type.replace(/^USAGE_PERIOD_TYPE_/, '') : ''
  const p = pct(c.creditUsagePercent)
  const end = at(period.end)
  return { ...(a.email ? { email: a.email } : {}), windows: p === undefined ? [] : [{ kind: 'subscription', label: type === 'WEEKLY' ? 'Weekly' : type === 'MONTHLY' ? 'Monthly' : 'Subscription', percent: p, ...(end ? { resetsAt: end } : {}) }] }
}

/** Every enabled Codex, Claude and Grok login the hub holds, read through the hub. One account failing does not fail the hub. */
export async function readHub(f: Fetch, hub: { url: string; key: string }, now = Date.now()): Promise<{ accounts: HubAccount[]; unread: string[] }> {
  const files = authFiles(await mgmt(f, hub, 'auth-files')).filter((a) => !a.disabled)
  const names: Record<string, HubAccount['provider']> = { codex: 'codex', claude: 'claude', xai: 'grok' }
  const accounts = await Promise.all(files.filter((a) => names[a.provider]).map(async (a): Promise<HubAccount> => {
    const provider = names[a.provider]!
    try { return { id: a.id, provider, ...(provider === 'codex' ? await readCodex(f, hub, a, now) : provider === 'claude' ? await readClaude(f, hub, a) : await readGrok(f, hub, a)) } }
    catch (e) { return { id: a.id, provider, ...(a.email ? { email: a.email } : {}), windows: [], error: e instanceof SourceError ? e.message : 'The hub could not read this account.' } }
  }))
  return { accounts, unread: [...new Set(files.filter((a) => !names[a.provider] && a.provider.trim()).map((a) => a.provider.trim()))].sort() }
}

/** Redeems one Codex credit of a hub account, then clears the hub's cooldown for it (a failed clear is a warning, the credit is spent). */
export async function consumeHubCredit(f: Fetch, hub: { url: string; key: string }, accountId: string, creditId: string, requestId: string): Promise<{ outcome: 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed'; warning?: string }> {
  const a = authFiles(await mgmt(f, hub, 'auth-files')).find((x) => x.id === accountId)
  if (!a || a.disabled || a.provider !== 'codex') throw new SourceError('The Codex hub account is missing or disabled.')
  const header = { Authorization: 'Bearer $TOKEN$', 'Content-Type': 'application/json', 'OpenAI-Beta': 'codex-1', Originator: 'Codex Desktop', ...(a.id_token?.chatgpt_account_id ? { 'Chatgpt-Account-Id': a.id_token.chatgpt_account_id } : {}) }
  const r = await viaHub(f, hub, a, header, `${CODEX_BASE}/rate-limit-reset-credits/consume`, { redeem_request_id: requestId, credit_id: creditId })
  const outcome = ({ reset: 'reset', nothing_to_reset: 'nothingToReset', no_credit: 'noCredit', already_redeemed: 'alreadyRedeemed' } as const)[(isObj(r) ? r.code : '') as 'reset']
  if (!outcome) throw new SourceError('The hub returned an unexpected reset-credit response.')
  if (outcome !== 'reset' && outcome !== 'alreadyRedeemed') return { outcome }
  const cleared = await mgmt(f, hub, 'reset-quota', { auth_index: a.auth_index }).then(() => true, () => false)
  return cleared ? { outcome } : { outcome, warning: 'Credit redeemed, but the hub cooldown could not be cleared. Routing may resume after its cooldown expires.' }
}
