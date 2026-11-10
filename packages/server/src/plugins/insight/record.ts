import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import type { TurnDone } from '../types.js'
import type { MarkRow, TurnRow } from './rows.js'


export const turnsOf = (ctx: Ctx) => ctx.store<TurnRow>('insight_turns')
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

/**
 * `turnDone` recorder: one compact row per working turn.
 * No message text, no tool input, no tool output is stored: only names, statuses, counts, times and scrubbed error reasons.
 */
export function recordTurn(ctx: Ctx, e: TurnDone): void {
  const turns = turnsOf(ctx)
  const user = ctx.tx.get(e.messageId)
  const startedAt = user?.createdAt ?? Date.now()
  const endedAt = Date.now()
  const sessionId = user?.sessionId ?? ctx.agents.get(e.agentId)?.currentSessionId ?? ''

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
