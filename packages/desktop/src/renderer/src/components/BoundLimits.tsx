import type { UsageLimitAccount } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { PlanBars } from './PlanBars'
import { t } from '../../../shared/i18n'
import './planbars.css'

const PROVIDER: Record<string, string> = { codex: 'codex', 'cursor-cli': 'cursor', grok: 'grok' }
/** A coding session's Details: the windows an outside quota source (Usage > Limits) reports for the engine account this session runs under; with none bound, the plan signed in on this computer for its engine (T3's limits on the thread card). Nothing when neither has numbers. */
export function BoundLimits({ engine, profileId }: { engine: string; profileId?: string }) {
  const [mine, setMine] = useState<UsageLimitAccount[]>([])
  useEffect(() => {
    let live = true
    void api.usageLimits().then((r) => { if (!live) return; const bound = r.accounts.filter((a) => a.profile === `${engine}:${profileId ?? 'default'}`); setMine(bound.length ? bound : r.accounts.filter((a) => !a.source && a.provider === PROVIDER[engine] && a.windows.some((w) => typeof w.percent === 'number'))) }, () => undefined)
    return () => { live = false }
  }, [engine, profileId])
  if (!mine.length) return null
  return (
    <section className="dp-sec" aria-labelledby="dp-h-quota" data-testid="dp-bound-limits">
      <div className="dp-head"><h3 id="dp-h-quota">{t('Plan limits')}</h3></div>
      <div className="dp-usage">{mine.map((a) => <PlanBars key={`${a.source?.id}:${a.source?.accountId ?? a.account}`} title={a.account ?? a.source?.label} windows={a.windows} detailed />)}</div>
    </section>
  )
}
