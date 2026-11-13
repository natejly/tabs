import type { AgentStatus, BrowserServerMsg, BrowserStep } from '@boathouse/protocol'

export type BrowserState = Extract<BrowserServerMsg, { t: 'state' }>
export type Word = 'Ready' | 'Thinking' | 'Working' | 'Needs you'

/** The plain status word for the Bot while its browser is on show. A pending sign-in/approval always reads "Needs you". */
export function statusWord(status: AgentStatus | undefined, st: Pick<BrowserState, 'held' | 'handoff'> | undefined, needsYou: boolean): Word {
  if (needsYou || st?.handoff) return 'Needs you'
  if (st?.held) return 'Ready'
  return status === 'working' ? 'Working' : status === 'thinking' ? 'Thinking' : status === 'waiting' ? 'Needs you' : 'Ready'
}

/** One line under the Bot's name in the drawer. */
export function statusLine(word: Word, held: boolean): string { return held ? 'Paused while you drive' : word }

/** Splits an address into its bold host and the muted rest for the bar. Page data: text only. */
export function addrParts(url: string): { host: string; rest: string; secure: boolean } {
  try { const u = new URL(url); return { host: u.host.replace(/^www\./, ''), rest: `${u.pathname === '/' ? '' : u.pathname}${u.search}`, secure: u.protocol === 'https:' } } catch { return { host: url.slice(0, 80), rest: '', secure: false } }
}

/** Chip next to the address: whether the site is on the owner's allowlist. */
export const allowChip = (st: Pick<BrowserState, 'url' | 'allowed' | 'site'>): 'Allowed site' | 'Asks first' | null => (!st.site ? null : st.allowed ? 'Allowed site' : 'Asks first')

export const stepsTitle = (name: string, held: boolean): string => (held ? `WHERE ${name.toUpperCase()} STOPPED` : `WHAT ${name.toUpperCase()} DID`)

/** A normalized address typed in the bar: bare hosts get https. Null when it cannot be an http(s) address. */
export function typedUrl(raw: string): string | null {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return null
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`); return /^https?:$/.test(u.protocol) ? u.href : null } catch { return null }
}

export type { BrowserStep }
