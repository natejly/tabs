import type { Row } from './model'
import { t } from '../../../../shared/i18n'

const CHECK: Record<string, 'ok' | 'warn' | 'bad' | undefined> = { passed: 'ok', pending: 'warn', failed: 'bad' }
const REVIEW: Record<string, 'ok' | 'warn' | 'bad' | undefined> = { approved: 'ok', 'review required': 'warn', 'changes requested': 'bad' }

/** Draft, checks, review state and size of one pull request. */
export function Badges({ r }: { r: Pick<Row, 'draft' | 'checks' | 'decision' | 'additions' | 'deletions' | 'state' | 'mergeable'> }) {
  return (
    <>
      {r.state !== 'open' && <span className="pr-badge" data-tone={r.state === 'merged' ? 'ok' : 'bad'}>{r.state}</span>}
      {r.draft && <span className="pr-badge">{t('draft')}</span>}
      {r.checks !== 'none' && r.checks !== 'unknown' && <span className="pr-badge" data-tone={CHECK[r.checks]}>{t('checks {checks}', { checks: r.checks })}</span>}
      {r.decision && <span className="pr-badge" data-tone={REVIEW[r.decision]}>{r.decision}</span>}
      {r.mergeable === 'conflicting' && <span className="pr-badge" data-tone="bad">{t('conflicts')}</span>}
      {(r.additions > 0 || r.deletions > 0) && <span className="pr-badge">+{r.additions} -{r.deletions}</span>}
    </>
  )
}
