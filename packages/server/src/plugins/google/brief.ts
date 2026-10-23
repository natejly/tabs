import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { allowedFor } from './accounts.js'
import { accounts, g, type Account } from './client.js'
import { calendars, rangeEvents, visible, type GEv } from './calendar.js'
import { ensureWatch, MAIL_WATCH_PROMPT, watchAgent } from '../routines/watch.js'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const UNREAD_Q = 'category:primary is:unread'

const clip = (s: string, n: number) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string) =>
  m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''

function when(e: GEv, tz: string): string {
  if (e.start?.date && !e.start.dateTime) return 'all day'
  const s = e.start?.dateTime
  if (!s) return ''
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(s)) } catch { return s }
}

async function agenda(ctx: Ctx, accountId: string, tz: string, now: Date, tag: string): Promise<string[]> {
  const cals = visible(await calendars(ctx, accountId))
  const ev = await rangeEvents(ctx, accountId, now.toISOString(), new Date(now.getTime() + 86_400_000).toISOString(), tz, cals, 12)
  return ev.slice(0, 12).map((e) => `- ${when(e, tz)} ${clip(e.summary || 'Busy', 80)}${tag}`)
}

async function unread(ctx: Ctx, a: Account, tag: string): Promise<string[]> {
  const list = await g(ctx, `${GMAIL}/messages`, { query: { q: UNREAD_Q, maxResults: 5 } }, a.id)
  const ids = ((list.messages ?? []) as { id: string }[]).slice(0, 5)
  const lines: string[] = []
  for (const { id } of ids) {
    const q = new URLSearchParams({ format: 'metadata' })
    q.append('metadataHeaders', 'From')
    q.append('metadataHeaders', 'Subject')
    const m = await g(ctx, `${GMAIL}/messages/${encodeURIComponent(id)}?${q}`, {}, a.id)
    const from = clip(hdr(m, 'from'), 80)
    const subject = clip(hdr(m, 'subject'), 80)
    if (from || subject) lines.push(`- ${from || 'Someone'} — ${subject || '(no subject)'}${tag}`)
  }
  return lines
}

/** Next 24 hours and unread primary mail. Throws when every account failed, so the morning brief retries. */
export async function googleSituation(ctx: Ctx, agent: Agent): Promise<string | undefined> {
  const rows = allowedFor(ctx, agent.id).filter((a) => !a.invalid).slice(0, 3)
  if (!rows.length) return undefined
  const tz = ctx.settings.timezone()
  const now = new Date()
  let failed = 0
  const cal: string[] = []
  const mail: string[] = []
  for (const a of rows) {
    const tag = rows.length > 1 ? ` (${a.email})` : ''
    try { cal.push(...await agenda(ctx, a.id, tz, now, tag)) } catch { failed++ }
    try { mail.push(...(await unread(ctx, a, tag)).slice(0, 5 - mail.length)) } catch { failed++ }
    if (mail.length >= 5) break
  }
  if (!cal.length && !mail.length && failed) throw new Error('Google is not answering')
  const parts = [
    cal.length ? `Next 24 hours:\n${cal.slice(0, 12).join('\n')}` : '',
    mail.length ? `Unread mail:\n${mail.slice(0, 5).join('\n')}` : '',
  ].filter(Boolean)
  return parts.join('\n\n') || undefined
}

/** One standing "needs a reply" watch per connected account, on a Bot that has Google. */
export function ensureMailWatches(ctx: Ctx): void {
  const agentId = watchAgent(ctx, 'google')
  if (!agentId) return
  for (const a of accounts(ctx).list()) {
    if (a.invalid) continue
    ensureWatch(ctx, {
      id: `gmail:${a.id}`,
      agentId,
      name: `New mail · ${a.email}`,
      prompt: MAIL_WATCH_PROMPT,
      trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail', key: `INBOX@${a.id}` },
    })
  }
}
