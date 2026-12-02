import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import type { TurnDone } from '../types.js'
import { isNudge } from './classify.js'
import type { ApprovalRow, MarkRow, RunRow, TurnRow } from './rows.js'

export const NUDGE_WINDOW_MS = 10 * 60_000
export const RETENTION_MS = 90 * 86_400_000

export const turnsOf = (ctx: Ctx) => ctx.store<TurnRow>('insight_turns')
export const runsOf = (ctx: Ctx) => ctx.store<RunRow>('insight_runs')
export const marksOf = (ctx: Ctx) => ctx.store<MarkRow & Record<string, unknown>>('insight_marks')

/**
 * A tool error as one short line with nothing the owner typed or a site returned in it: secrets, quoted text, paths, long numbers,
 * emails and everything after a URL's host are replaced. The trace keeps the first line the same way; this is stricter because rows live 90 days.
 */
export function errorReason(output: string): string {
  const line = (output.split('\n').find((l) => l.trim()) ?? '').replace(/(https?:\/\/[^\s/?#"')]+)[^\s"')]*/g, '$1') // first: the secret placeholder has a space that would end the URL early
  return redactSecrets(line)
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/(?<!:\/)(?:\/[\w.~@-]+){2,}/g, '<path>')
    .replace(/\d{4,}/g, '#')
    .replace(/\s+/g, ' ').trim().slice(0, 100)
}

/** The row of this Bot that ended just before a nudge at `at`, if it was within ten minutes. */
const before = <T extends { botId: string }>(rows: T[], botId: string, at: number, end: (r: T) => number | undefined): T | undefined =>
  rows.filter((r) => r.botId === botId && (end(r) ?? Infinity) <= at && at - end(r)! <= NUDGE_WINDOW_MS).sort((a, b) => end(b)! - end(a)!)[0]

/**
 * `turnDone` recorder: one compact row per working turn, the run record of a saved job, and the re-prompt link.
 * No message text, no tool input, no tool output is stored: only names, statuses, counts, times and scrubbed error reasons.
 */
export function recordTurn(ctx: Ctx, e: TurnDone): void {
  const turns = turnsOf(ctx), runs = runsOf(ctx)
  const user = ctx.tx.get(e.messageId)
  const startedAt = user?.createdAt ?? Date.now()
  const endedAt = Date.now()
  const sessionId = user?.sessionId ?? ctx.agents.get(e.agentId)?.currentSessionId ?? ''

  // A short nudge right after a turn means that turn did not give the owner what they wanted. Only a yes/no is kept, never the text.
  if (e.source === 'user' && isNudge(e.messageText)) {
    const t = before(turns.list().filter((r) => r.botId === e.agentId), e.agentId, startedAt, (r) => r.endedAt)
    if (t) turns.put({ ...t, reprompted: true })
    const r = before(runs.list().filter((x) => x.botId === e.agentId), e.agentId, startedAt, (x) => x.endedAt)
    if (r) runs.put({ ...r, reprompted: true })
  }

  const run = runs.get(e.messageId)
  if (run) runs.put({ ...run, endedAt, outcome: e.outcome ?? 'done', reasons: e.outcomeReasons ?? [], ...(marksOf(ctx).list().some((m) => m.turnId === e.messageId) ? { marked: true } : {}) })
  if (!e.outcome) return // plain chat: nothing to measure

  // ponytail: everything after the owner's message; a side turn running in parallel would add its calls here.
  const calls = (user ? ctx.tx.after(e.agentId, user.seq) : []).flatMap((x) => (x.body.kind === 'tool_call' && (x.body.status === 'done' || x.body.status === 'error') ? [x.body] : []))
  let rounds: number | undefined
  for (const line of ctx.trace.tail(80).reverse()) { // turn_end is traced just before this hook runs
    try {
      const t = JSON.parse(line) as { type?: string; agentId?: string; child?: boolean; rounds?: number }
      if (t.type === 'turn_end' && t.agentId === e.agentId && !t.child) { rounds = t.rounds; break }
    } catch { /* a cut line */ }
  }
  turns.put({
    id: e.messageId, botId: e.agentId, sessionId, turnId: e.messageId, startedAt, endedAt, outcome: e.outcome, reasons: e.outcomeReasons ?? [],
    ...(rounds !== undefined ? { rounds } : {}), toolCalls: calls.length, source: e.source,
    tools: calls.slice(0, 80).map((c) => (c.status === 'error' ? [c.name, 'error', errorReason(c.output ?? '')] : [c.name, 'ok']) as TurnRow['tools'][number]),
  })
}

/** Approvals by when they were asked and how they ended: just status and time, read from the transcript's approval cards. */
export function approvalRows(ctx: Ctx, since: number): ApprovalRow[] {
  // ponytail: scans every approval card once; fine at a weekly/on-demand cadence, add an index if it gets slow.
  const rows = ctx.db.prepare("SELECT json_extract(data,'$.createdAt') AS at, json_extract(data,'$.body.status') AS status FROM entries WHERE kind='approval'").all() as { at: number; status: string }[]
  return rows.filter((r) => r.at >= since)
}

/** Keep 90 days of turns and runs. Returns what was removed. */
export function prune(ctx: Ctx, now = Date.now()): { turns: number; runs: number } {
  const cut = now - RETENTION_MS
  const turns = turnsOf(ctx), runs = runsOf(ctx)
  const t = turns.list().filter((r) => r.endedAt < cut), r = runs.list().filter((x) => x.startedAt < cut)
  for (const x of t) turns.del(x.id)
  for (const x of r) runs.del(x.id)
  return { turns: t.length, runs: r.length }
}
