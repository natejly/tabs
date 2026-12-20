import { t } from '../../../shared/i18n'
/** Read-only rows from GET /api/errors. Rendered on the dev Loop log page. */
export function RecentErrors({ rows }: { rows: { ts: string; source?: string; scope: string; msg: string; botId?: string; stack?: string }[] }) {
  if (!rows.length) return <p className="hint">{t('No recent errors')}</p>
  const text = rows.map((r) => [r.ts, r.source, r.scope, r.botId, r.msg].filter(Boolean).join(' ') + (r.stack ? `\n${r.stack.split('\n').slice(0, 4).join('\n')}` : '')).join('\n')
  return <pre className="pane-instructions">{text}</pre>
}
