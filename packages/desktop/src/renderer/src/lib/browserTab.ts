import type { BrowserServerMsg, BrowserStep } from '@boathouse/protocol'

export type BrowserState = Extract<BrowserServerMsg, { t: 'state' }>
/** Splits an address into its bold host and the muted rest for the bar. Page data: text only. */
export function addrParts(url: string): { host: string; rest: string; secure: boolean; scheme: string; rawHost: string } {
  try { const u = new URL(url); return { host: u.host.replace(/^www\./, ''), rest: `${u.pathname === '/' ? '' : u.pathname}${u.search}`, secure: u.protocol === 'https:', scheme: `${u.protocol}//`, rawHost: u.host } } catch { return { host: url.slice(0, 80), rest: '', secure: false, scheme: '', rawHost: url.slice(0, 80) } }
}

/** Chip next to the address: whether the site is on the owner's allowlist. */
export const allowChip = (st: Pick<BrowserState, 'url' | 'allowed' | 'site'>): 'Allowed site' | 'Asks first' | null => (!st.site ? null : st.allowed ? 'Allowed site' : 'Asks first')

/** A normalized address typed in the bar: bare hosts get https. Null when it cannot be an http(s) address. */
export function typedUrl(raw: string): string | null {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return null
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`); return /^https?:$/.test(u.protocol) ? u.href : null } catch { return null }
}

export type { BrowserStep }
