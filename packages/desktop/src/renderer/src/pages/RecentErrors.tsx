/** One line per error from GET /api/errors, with the top of its stack, for the clipboard. */
export function errorsText(rows: { ts: string; source?: string; scope: string; msg: string; botId?: string; stack?: string }[]): string {
  return rows.map((r) => [r.ts, r.source, r.scope, r.botId, r.msg].filter(Boolean).join(' ') + (r.stack ? `\n${r.stack.split('\n').slice(0, 4).join('\n')}` : '')).join('\n')
}
