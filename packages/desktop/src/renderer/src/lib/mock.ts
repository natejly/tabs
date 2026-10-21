import type { AuditEvent, UsageResponse, UsageRow } from '@grokbot/protocol'

/** Dev-only sample data, active when the URL hash is `#mock` (for screenshotting populated layouts). */
export const isMock = () => window.location.hash === '#mock'

export function mockAudit(ids: string[]): AuditEvent[] {
  const now = Date.now()
  const a = ids[0], b = ids[1] ?? ids[0]
  const ev = (i: number, kind: string, agentId: string | undefined, data: Record<string, unknown>): AuditEvent => ({ id: `mock-${i}`, ts: now - i * 7 * 60_000, kind, agentId, data })
  return [
    ev(1, 'tool_call', a, { tool: 'bash', input: { command: 'git status' }, status: 'ok', authorizedBy: 'standing' }),
    ev(2, 'approval_decided', b, { surface: 'bash', status: 'allowed', decidedBy: 'you' }),
    ev(3, 'settings_change', undefined, { changes: { model: 'x', effort: 'high' } }),
    ev(4, 'heartbeat', a, { result: 'no_reply' }),
    ev(5, 'budget_refusal', b, { message: 'Daily spend limit reached' }),
    ev(6, 'kill_switch', undefined, { action: 'resume' }),
    ev(7, 'bridge_request', a, { type: 'fs.read', path: '/home/me/notes.md' }),
    ev(8, 'routine_run', b, { name: 'Morning digest' }),
  ]
}

export function mockUsage(ids: string[]): UsageResponse {
  const a = ids[0], b = ids[1] ?? ids[0]
  const rows: UsageRow[] = []
  for (let d = 0; d < 7; d++) {
    const day = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10)
    for (const [i, id] of [a, b].entries()) {
      rows.push({ day, agentId: id, source: i ? 'routine' : 'user', model: 'claude-sonnet-5-5', inputTokens: 40_000 + d * 5000, outputTokens: 9000, cacheReadTokens: 120_000, cacheWriteTokens: 8000, usd: 0.4 + ((d * 7 + i * 3) % 5) * 0.35 })
    }
  }
  const today = rows.filter((r) => r.day === rows[0].day)
  return { rows, today: { total: today.reduce((s, r) => s + r.usd, 0), perBot: Object.fromEntries(today.map((r) => [r.agentId, r.usd])) }, budget: { dailyUsdPerBot: 5, dailyUsdTotal: 20 } }
}
