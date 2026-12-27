import { errText } from '../api'
import { suggestionWhen } from './routines'
import type { AppRow, EntryBody, SuggestionPayload } from '@boathouse/protocol'

export const groupApps = (rows: AppRow[]) => ({
  accounts: rows.filter((r) => r.kind === 'account' || (r.app && r.kind !== 'mcp')),
  mcp: rows.filter((r) => r.kind === 'mcp'),
  builtin: rows.filter((r) => r.kind === 'builtin' && !r.app),
})

export type Tone = 'ok' | 'warn' | 'bad' | ''
export function pillOf(r: AppRow): { label: string; tone: Tone } {
  if (!r.enabledGlobally) return { label: 'Off', tone: '' }
  if (r.state === 'error') return { label: 'Error', tone: 'bad' }
  if (r.state === 'needs_review') return { label: 'Review changes', tone: 'warn' }
  if (r.state === 'needs_connection') return { label: r.account ? 'Sign-in expired' : 'Needs setup', tone: 'warn' }
  return r.usedBy.length || r.alwaysOn ? { label: 'On', tone: 'ok' } : { label: 'Off', tone: '' }
}

/** Whether a new Bot gets this app; null for always-on rows (they have no choice to show). */
export const defaultBadge = (r: AppRow): 'On for new Bots' | 'Off for new Bots' | null => (r.alwaysOn || r.defaultOn === undefined ? null : r.defaultOn ? 'On for new Bots' : 'Off for new Bots')

/** https is required except for localhost; null = fine. */
export function mcpUrlError(raw: string): string | null {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return 'Enter a valid URL' }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return null
  return 'The URL must start with https:// (http is only allowed for localhost)'
}

type Outbox = Extract<EntryBody, { kind: 'outbox' }>
export function outboxLabel(b: Outbox, now: number): string {
  switch (b.status) {
    case 'held': return b.dueAt - now > 0 ? `sends in ${Math.ceil((b.dueAt - now) / 1000)} s` : 'sending…'
    case 'sent': return 'Sent'
    case 'cancelled': return 'Cancelled'
    case 'failed': return `Failed${b.error ? `: ${errText(b.error)}` : ''}`
    case 'stale': return 'Not sent (server was offline)'
  }
}

/** The full text behind a suggestion card's "Show more". */
export function suggestionText(p: SuggestionPayload): string {
  switch (p.kind) {
    case 'skill': return p.body
    case 'agent': return p.instructions
    case 'routine': return `${p.prompt}\n\nSchedule: ${suggestionWhen(p) ?? p.cron}`
    case 'crew':
    case 'group_chat': return p.memberIds.join(', ')
    case 'integration': return ''
    case 'profile': return p.text
  }
}

/** Desktop-owned browser + loopback; the server owns PKCE and tokens. Rejects (without finishing) if sign-in fails or times out. */
export async function runOAuth(d: {
  listen(): Promise<{ redirectUri: string }>
  start(redirectUri: string): Promise<{ url: string }>
  open(url: string): Promise<{ code: string; state: string; iss?: string; error?: string }>
  finish(code: string, state: string, extra: { iss?: string; error?: string }): Promise<unknown>
}): Promise<void> {
  const { redirectUri } = await d.listen()
  const { url } = await d.start(redirectUri)
  const { code, state, ...extra } = await d.open(url)
  await d.finish(code, state, extra)
}
/** "Sent to Alex — Re: offsite plan": plain text, no icon (the card it replaces is gone). */
export function sentRecord(o: Extract<EntryBody, { kind: 'outbox' }>): string {
  const first = o.to?.[0]
  const who = first ? `${first.replace(/\s*<.*>$/, '') || first}${o.to!.length > 1 ? ` +${o.to!.length - 1}` : ''}` : ''
  const what = (o.subject || o.preview || o.summary || '').replace(/\s+/g, ' ').trim().slice(0, 80)
  return `Sent${who ? ` to ${who}` : ''}${what ? ` \u2014 ${what}` : ''}`
}

