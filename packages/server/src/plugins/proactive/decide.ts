import { isNarration, routineIntent } from '../../gateapi.js'

const FILLER = /^(still (working|running|going)( on it)?|no change|nothing new|nothing to report|nothing happened|no news|no update|in progress|working on it|all good|status quo|same as before)[.!]?$/i
const QUIET = /\b(no change|nothing new|still working|no update)\b/i
const LOUD = /\b(blocked|failed|need you|decide|decided|finished|done|stalled|error|arrived|landed|merged|shipped)\b/i

/** A check-in is worth sending. Filler ("still working", "no change") is not. */
export function worthReporting(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (isNarration(t)) return false
  if (FILLER.test(t)) return false
  if (QUIET.test(t) && !LOUD.test(t)) return false
  return true
}

const BACK = /\b(?:i'll|i will)\s+(?:check back|follow up|look again|ping you)\b/i
const LANDS = /\b(?:i'll|i will)\b[^.!\n]{0,80}\b(?:once|when)\s+(.{3,60}?)\s+(?:lands|arrives|finishes|ships|merges)\b/i
const INN = /\bin\s+(\d+)\s+(minute|hour)s?\b/i

/** A promise to check back or act once something lands. */
export function promiseOf(text: string, now = Date.now()): { what: string; at: number } | null {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  if (!line || line.length > 500 || line.includes('?')) return null
  const lands = LANDS.exec(line)
  if (!BACK.test(line) && !lands) return null
  const inn = INN.exec(line)
  let at = now + 60 * 60_000
  if (inn) {
    const n = Math.max(1, Number(inn[1]))
    at = now + n * (inn[2]!.toLowerCase().startsWith('hour') ? 3_600_000 : 60_000)
  }
  if (at < now + 60_000) at = now + 15 * 60_000
  const what = (lands?.[1] ?? 'what you are waiting on').replace(/[^\p{L}\p{N} _.,'/#-]/gu, '').replace(/[.!]+$/, '').trim().slice(0, 80)
  return { what, at }
}

const AGAIN = /\b(again|each time|whenever|regularly|from now on|every time|next time)\b/i
const FINISHED = /\b(done|finished|shipped|merged|committed|all set)\b/i
const NOT_DONE = /\b(not done|isn't done|is not done|waiting on|failed because)\b/i

/** One routine to offer after finished work that the owner is likely to ask for again. Null when it is not grounded. */
export function followUp(user: string, assistant: string): { name: string; prompt: string; cron: string; reason: string } | null {
  if (routineIntent(user)) return null
  if (promiseOf(assistant)) return null
  if (NOT_DONE.test(assistant) || !FINISHED.test(assistant)) return null
  if (!AGAIN.test(user)) return null
  const name = user.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').slice(0, 80)
  if (name.length < 3) return null
  return { name, prompt: user.trim().slice(0, 500), cron: '0 9 * * 1', reason: `Run this on a schedule? ${name}`.slice(0, 200) }
}

/** Inbox morning digest. Empty sections are left out. Nothing at all is null. */
export function digestBody(o: { overnight: string[]; waiting: string[]; today: string[] }): string | null {
  const bit = (label: string, xs: string[]) => (xs.length ? `${label}: ${xs.slice(0, 5).join('; ')}` : '')
  const parts = [bit('Overnight', o.overnight), bit('Waiting on you', o.waiting), bit('Today', o.today)].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}
