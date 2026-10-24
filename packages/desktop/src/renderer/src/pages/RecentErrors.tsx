/** Read-only rows from GET /api/errors. Rendered on the tweaker Loop log page. */
export function RecentErrors({ rows }: { rows: { ts: string; scope: string; msg: string; botId?: string }[] }) {
  const text = rows.length ? rows.map((r) => [r.ts, r.scope, r.botId, r.msg].filter(Boolean).join(' ')).join('\n') : 'Empty'
  return <pre className="pane-instructions">{text}</pre>
}
