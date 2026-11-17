import { toolLabel, type PlanItem } from '@boathouse/protocol'
import { redactSecrets } from '../../redact.js'

export type HandoffStatus = 'done' | 'partial' | 'needs' | 'unverified'
export interface HandoffFile { id: string; name: string; size: number; kind: string; version: number }
export interface HandoffData {
  status: HandoffStatus
  files: HandoffFile[]
  /** Plain lines, one per item; the card joins them ("Done: a; b +2"). */
  done: string[]
  notDone: string[]
  needs: string[]
  /** An approval card expired unseen: the title the owner can approve again. */
  resume?: string
  /** The owner pressed Approve and resume; the next card of this chat updates this one. */
  resuming?: true
  /** Nothing finished and a step failed (an approved write that errored): the card says so instead of "Partly done". */
  failedOnly?: true
}

export interface HandoffInput {
  outcome: 'done' | 'partial' | 'blocked' | 'unverified'
  reasons: string[]
  files: HandoffFile[]
  todos: PlanItem[]
  /** Last failed call per tool name that the outcome counted. */
  failed: { name: string; input: unknown; /** Why it failed: the tool's own error, first line. */ reason?: string }[]
  asks: { status: string; title: string; by?: string }[]
}

const ENDS: Record<string, string> = {
  round_limit: 'stopped at the step limit',
  loop_detected: 'stopped because it was repeating itself',
  max_tokens: 'the reply hit the length limit',
  error: 'a connection error ended the turn',
  aborted: 'it was stopped',
  refusal: 'the model declined to continue',
}
const one = (s: string, n = 90): string => { const t = redactSecrets(s).replace(/\s+/g, ' ').replace(/\?$/, '').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }

/** What the closing card says. Pure: the turn's facts in, owner-readable lines out. */
export function buildHandoff(i: HandoffInput): HandoffData {
  // 'unverified' never gets a status chip of its own (everyday writes would be noise); with files it reads as just the files.
  const status: HandoffStatus = i.outcome === 'blocked' ? 'needs' : i.outcome === 'unverified' ? 'done' : i.outcome
  const open = (t: PlanItem) => t.status === 'pending' || t.status === 'in_progress'
  const done = i.todos.filter((t) => t.status === 'completed').map((t) => one(t.content))
  const notDone = [
    ...i.todos.filter(open).map((t) => one(t.content)),
    ...i.failed.map((f) => `${one(toolLabel(f.name, f.input))} (failed${f.reason ? `: ${one(f.reason, 80)}` : ''})`),
    ...i.reasons.filter((r) => r in ENDS && i.outcome !== 'blocked').map((r) => ENDS[r]!),
  ]
  const expired = i.asks.filter((a) => a.status === 'expired')
  const denied = i.asks.filter((a) => a.status === 'denied')
  const needs = [
    ...expired.map((a) => `${one(a.title)} (the approval expired)`),
    ...denied.map((a) => `${one(a.title)} (${a.by === 'mode' ? 'blocked by your approval settings' : 'you denied it'})`),
    ...(i.reasons.includes('question') ? ['your answer to the question above'] : []),
    ...(i.reasons.includes('denials_stop') && !expired.length && !denied.length ? ['an approval it could not get'] : []),
  ]
  // A failed step with nothing else wrong reads as what it is, not as a half-finished job.
  const failedOnly = status === 'partial' && i.failed.length > 0 && !done.length && notDone.length === i.failed.length && !needs.length
  return {
    status, files: i.files, done, notDone, needs,
    ...(failedOnly ? { failedOnly: true as const } : {}),
    ...(expired[0] ? { resume: one(expired[0].title, 120) } : {}),
  }
}

/** "a; b; c +2". */
export const joinMax = (items: string[], max = 3): string => items.slice(0, max).join('; ') + (items.length > max ? ` +${items.length - max}` : '')

export const STATUS_CHIP: Record<HandoffStatus, string> = { done: 'Done', partial: 'Partly done', needs: 'Needs you', unverified: 'Not verified' }
/** The card's chip: a failure-only turn says so plainly. */
export const chipOf = (d: Pick<HandoffData, 'status' | 'failedOnly'>): string => (d.failedOnly ? "Didn't finish" : STATUS_CHIP[d.status])

/** The same lines for the card's text fallback and iOS. */
export function lines(d: HandoffData): string[] {
  return [d.done.length && `Done: ${joinMax(d.done)}`, d.notDone.length && `Not done: ${joinMax(d.notDone)}`, d.needs.length && `Needs you: ${joinMax(d.needs)}`].filter(Boolean) as string[]
}
