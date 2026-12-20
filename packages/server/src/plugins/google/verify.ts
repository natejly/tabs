import { createHash } from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { g } from './client.js'
import { mdToText } from './mail.js'
import { bodyOf, header } from './tools.js' // function-level use only: tools.ts <-> outbox.ts <-> verify.ts is an import cycle

export type Verify = { state: 'ok' | 'differs' | 'unread'; diffs?: string[] }
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const CAL = 'https://www.googleapis.com/calendar/v3'

/** The lowercase addresses in a header value (display names and quotes ignored). */
const addrs = (v: string): string[] => [...new Set((v.match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? []).map((s) => s.toLowerCase()))].sort()
const norm = (s: string): string => s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim()
const hash = (s: string): string => createHash('sha256').update(norm(s)).digest('hex')
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const verdict = (diffs: string[]): Verify => (diffs.length ? { state: 'differs', diffs } : { state: 'ok' })
const unread = (e: unknown): Verify => ({ state: 'unread', diffs: [errMsg(e).slice(0, 200)] })

export interface Wanted { to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string }

/** A Gmail message (format=full) against what was approved: recipients, subject and the plain-text body hash. */
export function compareMessage(m: { labelIds?: string[]; payload?: Parameters<typeof header>[0] }, w: Wanted, sent: boolean): Verify {
  const diffs: string[] = []
  const p = m.payload ?? {}
  if (sent && !m.labelIds?.includes('SENT')) diffs.push('Not in Sent mail')
  for (const [name, want] of [['To', w.to], ['Cc', w.cc ?? []], ['Bcc', w.bcc ?? []]] as const) {
    const a = addrs(want.join(',')), b = addrs(header(p, name.toLowerCase()))
    if (a.join() !== b.join()) diffs.push(`${name} differs: approved ${a.join(', ') || 'none'}, Gmail has ${b.join(', ') || 'none'}`)
  }
  if (squash(header(p, 'subject')) !== squash(w.subject)) diffs.push('Subject differs')
  if (hash(bodyOf(p)) !== hash(mdToText(w.body))) diffs.push('Body differs')
  return verdict(diffs)
}

/** Read a just-sent message back from that account's mailbox. Never throws: the mail was sent whatever this says. */
export async function verifySent(ctx: Ctx, accountId: string, messageId: string | undefined, w: Wanted): Promise<Verify> {
  if (!messageId) return { state: 'unread', diffs: ['Gmail did not return the id of the sent message'] }
  try { return compareMessage(await g(ctx, `${GMAIL}/messages/${encodeURIComponent(messageId)}`, { query: { format: 'full' } }, accountId), w, true) } catch (e) { return unread(e) }
}

/** A saved draft read back. */
export async function verifyDraft(ctx: Ctx, accountId: string, draftId: string | undefined, w: Wanted): Promise<Verify> {
  if (!draftId) return { state: 'unread', diffs: ['Gmail did not return the draft id'] }
  try { return compareMessage(((await g(ctx, `${GMAIL}/drafts/${encodeURIComponent(draftId)}`, { query: { format: 'full' } }, accountId)) as { message?: object }).message ?? {}, w, false) } catch (e) { return unread(e) }
}

type When = { dateTime?: string; date?: string }
/** A calendar write read back: title, start, end, attendees (each requested one must be on it) and location against what was requested. */
export async function verifyEvent(ctx: Ctx, accountId: string, calendarId: string, eventId: string | undefined, want: { summary?: string; start?: When; end?: When; attendees?: { email: string }[]; location?: string }): Promise<Verify> {
  if (!eventId) return { state: 'unread', diffs: ['Google did not return the event id'] }
  try {
    const e = (await g(ctx, `${CAL}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {}, accountId)) as { summary?: string; start?: When; end?: When; attendees?: { email: string }[]; location?: string }
    const diffs: string[] = []
    const same = (a?: When, b?: When) => (a?.dateTime ? Date.parse(a.dateTime) === Date.parse(b?.dateTime ?? '') : a?.date === b?.date)
    if (want.summary !== undefined && want.summary !== e.summary) diffs.push('title')
    if (want.start && !same(want.start, e.start)) diffs.push('start')
    if (want.end && !same(want.end, e.end)) diffs.push('end')
    if (want.location !== undefined && want.location !== (e.location ?? '')) diffs.push('location')
    const have = new Set((e.attendees ?? []).map((a) => a.email.toLowerCase()))
    const missing = (want.attendees ?? []).filter((a) => !have.has(a.email.toLowerCase()))
    if (missing.length) diffs.push(`attendees (missing ${missing.map((a) => a.email).join(', ')})`)
    return verdict(diffs)
  } catch (e) { return unread(e) }
}

/** The short form put in a tool's JSON result. */
export const verdictText = (v: Verify): string => (v.state === 'differs' ? `differs: ${(v.diffs ?? []).join('; ')}` : v.state)
