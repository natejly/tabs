import { redactSecrets } from '../../redact.js'

/** 'partial' and 'unverified' only exist on cards written before the status card was dropped. */
export type HandoffStatus = 'done' | 'partial' | 'needs' | 'unverified'
export interface HandoffFile { id: string; name: string; size: number; kind: string; version: number }
export interface HandoffData {
  status: HandoffStatus
  files: HandoffFile[]
  /** Plain lines, one per item; the card joins them ("Needs you: a; b +2"). */
  needs: string[]
  /** An approval card expired unseen: the title the owner can approve again. */
  resume?: string
  /** The owner pressed Approve and resume; the next card of this chat updates this one. */
  resuming?: true
}

export interface HandoffInput {
  outcome: 'done' | 'partial' | 'blocked' | 'unverified'
  reasons: string[]
  files: HandoffFile[]
  asks: { status: string; title: string; by?: string }[]
}

const one = (s: string, n = 90): string => { const t = redactSecrets(s).replace(/\s+/g, ' ').replace(/\?$/, '').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }

/** What the closing card says: the files to open, or what needs the owner. Progress and failures are the reply's job, not a card's. */
export function buildHandoff(i: HandoffInput): HandoffData {
  const expired = i.asks.filter((a) => a.status === 'expired')
  const denied = i.asks.filter((a) => a.status === 'denied')
  const blockedByMode = denied.filter((a) => a.by === 'mode') // the owner's own denial ends the story; only a settings block is news
  const needs = [
    ...expired.map((a) => `${one(a.title)} (the approval expired)`),
    ...blockedByMode.map((a) => `${one(a.title)} (blocked by your approval settings)`),
    ...(i.reasons.includes('question') ? ['your answer to the question above'] : []),
    ...(i.reasons.includes('denials_stop') && !expired.length && !denied.length ? ['an approval it could not get'] : []),
  ]
  return { status: i.outcome === 'blocked' && needs.length ? 'needs' : 'done', files: i.files, needs, ...(expired[0] ? { resume: one(expired[0].title, 120) } : {}) }
}

/** "a; b; c +2". */
export const joinMax = (items: string[], max = 3): string => items.slice(0, max).join('; ') + (items.length > max ? ` +${items.length - max}` : '')

export const STATUS_CHIP: Record<HandoffStatus, string> = { done: 'Done', partial: 'Partly done', needs: 'Needs you', unverified: 'Not verified' }

/** The same lines for the card's text fallback and iOS. */
export const lines = (d: Pick<HandoffData, 'needs'>): string[] => (d.needs.length ? [`Needs you: ${joinMax(d.needs)}`] : [])
