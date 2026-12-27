import { isSensitiveSite, type ChromeExpiry, type ChromeGrant, type ChromeImportResult, type ChromeLogin, type ChromeOrigin } from '@boathouse/protocol'
import { formatRelative } from '../../lib/format'

/** The pure side of the "Import from Chrome" flow: what the pickers list, what the preview says, and the fixed copy. */

export const WARNING =
  'These sites will treat the Bot as you. It can read mail, post, buy and change settings on anything you import. Only choose sites you would let it use.'
export const KEYCHAIN =
  'macOS will ask to let Tabs read "Chrome Safe Storage". That is Chrome\'s key, and it is how your logins are unlocked on this Mac. Click Allow. Tabs uses it once, only for the sites you chose, and does not keep it.'
export const ONLY_COOKIES = 'Only cookies are copied: no passwords, history, autofill or other data. Cookie values are never shown, logged or sent to the AI model. Revoke removes them from the Bot\'s computer.'
export const SCREEN_ASKS = 'While a Bot has imported logins, everything it does on its screen and every shell command it runs asks you first. You can turn that off per Bot in its settings.'

export const SENSITIVE_WARNING =
  'With this login the Bot could move money or reset other accounts, not just read them. It lasts at most 1 day, whatever you choose below.'
export const EXPIRY_OPTIONS: { value: ChromeExpiry; label: string }[] = [
  { value: '1d', label: '1 day' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }, { value: 'cookies', label: 'Until the cookies expire' },
]
export const confirmSensitive = (site: string): string => `Type ${site} to allow it`

export const profileLabel = (p: { dir: string; name: string }): string => (p.name === p.dir ? p.dir : `${p.name} (${p.dir})`)

/** "github.com · 14 cookies · used 2d ago" */
export function siteLabel(o: ChromeOrigin, now: number): string {
  const n = `${o.cookies} cookie${o.cookies === 1 ? '' : 's'}`
  return `${o.site} · ${n}${o.lastUsed ? ` · used ${formatRelative(o.lastUsed, now)}` : ''}`
}

/** Sites to offer in the picker: not chosen yet, and not sensitive (those sit in their own group). Combobox labels map back to the site through `siteOf`. */
export function offered(origins: ChromeOrigin[], chosen: string[], now: number): { labels: string[]; siteOf: Map<string, string> } {
  const siteOf = new Map<string, string>()
  for (const o of origins) if (!chosen.includes(o.site) && !isSensitiveSite(o.site)) siteOf.set(siteLabel(o, now), o.site)
  return { labels: [...siteOf.keys()], siteOf }
}

export interface PreviewRow { site: string; cookies: number; hosts: string[]; imported: boolean; sensitive: boolean }
/** Exactly what Import will copy: the chosen sites, their cookie counts and hosts. A site Chrome no longer has is dropped. */
export function previewOf(origins: ChromeOrigin[], chosen: string[], granted: string[]): PreviewRow[] {
  return chosen.flatMap((s) => {
    const o = origins.find((x) => x.site === s)
    return o ? [{ site: s, cookies: o.cookies, hosts: o.hosts, imported: granted.includes(s), sensitive: isSensitiveSite(s) }] : []
  })
}
export const totalCookies = (rows: PreviewRow[]): number => rows.reduce((n, r) => n + r.cookies, 0)

export const importLabel = (n: number, running: boolean): string => (running ? 'Waiting for macOS permission…' : `Import ${n} site${n === 1 ? '' : 's'}`)

/** "Expires in 6 days", "Expires in 3 hours", "Expired". */
export function expiryText(expiresAt: number, now: number): string {
  const ms = expiresAt - now
  if (ms <= 0) return 'Expired'
  const [n, unit] = ms >= 86_400_000 ? [Math.floor(ms / 86_400_000), 'day'] : ms >= 3_600_000 ? [Math.floor(ms / 3_600_000), 'hour'] : [Math.max(1, Math.floor(ms / 60_000)), 'minute']
  return `Expires in ${n} ${unit}${n === 1 ? '' : 's'}`
}

export function grantLine(g: ChromeGrant, now: number): string {
  const n = `${g.cookieCount} cookie${g.cookieCount === 1 ? '' : 's'}`
  if (g.status === 'revoking') return "Will be removed when the Bot's computer starts"
  if (g.status === 'missing') return `Not in the Bot's browser any more · ${n} were imported ${formatRelative(g.importedAt, now)}`
  if (g.status === 'expired') return `Expired · removed from the Bot's browser · ${n} were imported ${formatRelative(g.importedAt, now)}`
  return `${g.source === 'box-signin' || g.source === 'web-tab' ? sourceLabel(g.source) : 'imported'} ${formatRelative(g.importedAt, now)} · ${n}${g.expiresAt ? ` · ${expiryText(g.expiresAt, now)}` : ''}`
}

export function resultLines(r: ChromeImportResult): string[] {
  const done = Object.entries(r.imported).map(([s, n]) => `${s}: ${n} cookie${n === 1 ? '' : 's'} copied`)
  const skipped = Object.entries(r.skipped).filter(([, n]) => n > 0).map(([s, n]) => `${s}: ${n} could not be read and was left out`)
  return [...done, ...skipped]
}

/** Sites a Re-import should refresh. A removal already in progress is left alone, and a sensitive site is re-added by name in the picker. */
export function reimportSites(grants: { site: string; status: string }[]): string[] {
  return grants.filter((g) => g.status !== 'revoking' && !isSensitiveSite(g.site)).map((g) => g.site)
}

export const confirmRevoke = (site: string): string => `Remove ${site} logins from the Bot's computer?`
export const confirmForget = (n: number): string => `Remove all ${n} imported login${n === 1 ? '' : 's'} from the Bot's computer?`

// ---- sign in on the Bot's computer (the fallback for sites that reject a copied session) ----
export const SIGNIN_LINK = "Sign in on the Bot's computer instead"
export const SIGNIN_DONE = 'Done signing in'
export const signinHint = (site: string): string => `Sign in to ${site} on the Bot's screen above, then press Done.`
export const sourceLabel = (source: ChromeGrant['source']): string => (source === 'box-signin' ? "Signed in on the Bot's computer" : source === 'web-tab' ? 'Shared from a Browser tab' : 'From your Mac')
/** The sign-in link is offered on every grant row and picker row; a sensitive site needs its name typed first. */
export const signinNeedsName = (site: string): boolean => isSensitiveSite(site)

// ---- Settings › Logins: every Bot's grants in one list ----
export const LOGIN_STATUS = { active: '', expired: 'Expired', missing: 'Signed out', revoking: 'Removing' } as const
export const needsRenew = (l: { status: ChromeLogin['status'] }): boolean => l.status === 'expired' || l.status === 'missing'
/** "Expires in 6 days" / "Expired" / "Signed out" / "Removing"; an active login with no date says so. */
export function loginStatus(l: ChromeLogin, now: number): string {
  if (l.status !== 'active') return LOGIN_STATUS[l.status]
  return l.expiresAt ? expiryText(l.expiresAt, now) : 'No expiry'
}
export const loginLine = (l: ChromeLogin, now: number): string => `${sourceLabel(l.source)} · ${loginStatus(l, now)}`
/** Settings > Browser has a row for each login a Bot can use now. Copied ones come from their own list. */
export const listed = (l: ChromeLogin): boolean => (l.source === 'web-tab' || l.source === 'chrome') && l.status === 'active'
/** The Bots, A-Z, that hold a login with no row there: one the site signed out, one that expired, or one signed in on the Bot's computer. "Sign out everywhere" ends those too. */
export const unlistedBots = (rows: ChromeLogin[]): string[] => [...new Set(rows.filter((l) => l.source !== 'copied' && l.status !== 'revoking' && !listed(l)).map((l) => l.agentName))].sort((a, b) => a.localeCompare(b))
/** Rows grouped by Bot, Bots A-Z, sites A-Z. */
export function groupByBot(rows: ChromeLogin[]): { agentId: string; agentName: string; rows: ChromeLogin[] }[] {
  const m = new Map<string, { agentId: string; agentName: string; rows: ChromeLogin[] }>()
  for (const r of rows) (m.get(r.agentId) ?? m.set(r.agentId, { agentId: r.agentId, agentName: r.agentName, rows: [] }).get(r.agentId)!).rows.push(r)
  return [...m.values()].map((g) => ({ ...g, rows: [...g.rows].sort((a, b) => a.site.localeCompare(b.site)) })).sort((a, b) => a.agentName.localeCompare(b.agentName))
}

/** Renew from Settings: the Bot's Computer tab opens with the picker preselected on this site. Consumed once by that Bot's ChromeImport. */
let renewPending: { agentId: string; site: string } | null = null
export const requestRenew = (agentId: string, site: string): void => { renewPending = { agentId, site } }
export const consumeRenew = (agentId: string): string | null => { if (renewPending?.agentId !== agentId) return null; const s = renewPending.site; renewPending = null; return s }
