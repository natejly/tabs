import type { ChromeGrant, ChromeImportResult, ChromeOrigin } from '@boathouse/protocol'
import { formatRelative } from './format'

/** The pure side of the "Import from Chrome" flow: what the pickers list, what the preview says, and the fixed copy. */

export const WARNING =
  'These sites will treat the Bot as you. It can read mail, post, buy and change settings on anything you import. Only choose sites you would let it use.'
export const KEYCHAIN =
  'macOS will ask to let Boathouse read "Chrome Safe Storage". That is Chrome\'s key, and it is how your logins are unlocked on this Mac. Click Allow. Boathouse uses it once, only for the sites you chose, and does not keep it.'
export const ONLY_COOKIES = 'Only cookies are copied: no passwords, history, autofill or other data. Cookie values are never shown, logged or sent to the AI model. Revoke removes them from the Bot\'s computer.'
export const SCREEN_ASKS = 'While a Bot has imported logins, everything it does on its screen and every shell command it runs asks you first. You can turn that off per Bot in its settings.'

export const profileLabel = (p: { dir: string; name: string }): string => (p.name === p.dir ? p.dir : `${p.name} (${p.dir})`)

/** "github.com · 14 cookies · used 2d ago" */
export function siteLabel(o: ChromeOrigin, now: number): string {
  const n = `${o.cookies} cookie${o.cookies === 1 ? '' : 's'}`
  return `${o.site} · ${n}${o.lastUsed ? ` · used ${formatRelative(o.lastUsed, now)}` : ''}`
}

/** Sites to offer in the picker: not chosen yet. Combobox labels map back to the site through `siteOf`. */
export function offered(origins: ChromeOrigin[], chosen: string[], now: number): { labels: string[]; siteOf: Map<string, string> } {
  const siteOf = new Map<string, string>()
  for (const o of origins) if (!chosen.includes(o.site)) siteOf.set(siteLabel(o, now), o.site)
  return { labels: [...siteOf.keys()], siteOf }
}

export interface PreviewRow { site: string; cookies: number; hosts: string[]; imported: boolean }
/** Exactly what Import will copy: the chosen sites, their cookie counts and hosts. A site Chrome no longer has is dropped. */
export function previewOf(origins: ChromeOrigin[], chosen: string[], granted: string[]): PreviewRow[] {
  return chosen.flatMap((s) => {
    const o = origins.find((x) => x.site === s)
    return o ? [{ site: s, cookies: o.cookies, hosts: o.hosts, imported: granted.includes(s) }] : []
  })
}
export const totalCookies = (rows: PreviewRow[]): number => rows.reduce((n, r) => n + r.cookies, 0)

export const importLabel = (n: number, running: boolean): string => (running ? 'Waiting for macOS permission…' : `Import ${n} site${n === 1 ? '' : 's'}`)

export function grantLine(g: ChromeGrant, now: number): string {
  const n = `${g.cookieCount} cookie${g.cookieCount === 1 ? '' : 's'}`
  if (g.status === 'revoking') return "Will be removed when the Bot's computer starts"
  if (g.status === 'missing') return `Not in the Bot's browser any more · ${n} were imported ${formatRelative(g.importedAt, now)}`
  return `imported ${formatRelative(g.importedAt, now)} · ${n}`
}

export function resultLines(r: ChromeImportResult): string[] {
  const done = Object.entries(r.imported).map(([s, n]) => `${s}: ${n} cookie${n === 1 ? '' : 's'} copied`)
  const skipped = Object.entries(r.skipped).filter(([, n]) => n > 0).map(([s, n]) => `${s}: ${n} could not be read and was left out`)
  return [...done, ...skipped]
}

/** Sites a Re-import should refresh. A removal already in progress is left alone. */
export function reimportSites(grants: { site: string; status: string }[]): string[] {
  return grants.filter((g) => g.status !== 'revoking').map((g) => g.site)
}

export const confirmRevoke = (site: string): string => `Remove ${site} logins from the Bot's computer?`
export const confirmForget = (n: number): string => `Remove all ${n} imported login${n === 1 ? '' : 's'} from the Bot's computer?`
