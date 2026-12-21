import { SETTINGS_PATHS } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { formatUptime, groupBySurface, levelBadge, type HealthSummary } from '../lib/health'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec, type Save } from './common'
import { Switch, Button } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import { t, localeTag } from '../../../shared/i18n'
import { clock } from '../lib/timeFormat'

const THRESHOLDS = [1, 3, 5, 10, 25, 50]

/** Recent errors grouped by surface; shared by Logs (Dev mode). */
function ErrorGroups({ recent }: { recent: HealthSummary['recent'] }) {
  return (
    <>
      {groupBySurface(recent).map((g) => (
          <div key={g.surface}>
            <p><span className={`badge ${levelBadge(g.worst)}`}>{g.worst}</span> {g.surface} ({g.rows.length})</p>
            <ul className="list">
              {g.rows.map((r, i) => (
                <li key={`${r.ts}${i}`} className="list-item">
                  <span className={`badge ${levelBadge(r.level)}`}>{r.level}</span> <span className="hint">{clock(r.ts, { hour: 'numeric', minute: '2-digit', second: '2-digit' })} {r.scope}</span> {r.msg}
                </li>
              ))}
            </ul>
          </div>
      ))}
    </>
  )
}

/** Dev mode, Raw health: what went wrong in the last 24 h, from GET /api/health/summary. */
export function HealthPage({ save }: { save: Save }) {
  const { settings } = useApp()
  const [s, setS] = useState<HealthSummary | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { setErr(null); api.healthSummary().then(setS).catch(setErr) }, [])
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { // new failures show up live while the page is open
    if (!viewActive) return
    const t = setInterval(() => { if (!document.hidden) api.healthSummary().then(setS).catch(() => {}) }, 5000)
    return () => clearInterval(t)
  }, [viewActive])
  const digest = settings?.healthDigest ?? { enabled: false, threshold: 5 }
  const stat = (label: string, n: number, bad = true) => (
    <SettingRow key={label} label={label}><span className={n && bad ? 'badge bad' : 'badge'}>{n}</span></SettingRow>
  )
  return (
    <>
      <Sec title={t('Raw health')} setting="rawhealth.summary" actions={<Button onClick={load} size="sm">{t('Refresh')}</Button>}>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {s && (
          <>
            {stat('Crashes (24 h)', s.crashes)}
            {stat('Failed background wakes', s.failedWakes)}
            {stat('Stuck jobs', s.stuckJobs.length)}
            {stat('Failed sends', s.failedSends)}
            {stat('Failed pushes', s.failedPushes)}
            {stat('Reconnects since start', s.reconnects, false)}
            <SettingRow label={t('Server up for')}><span className="badge">{formatUptime(s.uptimeMs)}</span></SettingRow>
            {s.googleInvalid?.map((e) => <p key={e} className="hint">{t('Google needs a sign-in for {e}. Reconnect it in {google}.', { e, google: SETTINGS_PATHS.google })}</p>)}
            {s.stuckJobs.map((j) => <p key={j.id} className="hint">{t('Stuck {kind}: {title} (since {v2})', { kind: j.kind, title: j.title, v2: new Date(j.since).toLocaleString(localeTag()) })}</p>)}
          </>
        )}
      </Sec>
      <Sec title={t('Errors by surface')} setting="rawhealth.errors">
        {s && !s.recent.length && <p className="hint">{t('No recent errors')}</p>}
        {s && <ErrorGroups recent={s.recent} />}
      </Sec>
      <Sec title={t('Daily digest')}>
        <SettingRow setting="rawhealth.digest" label={t('Tell me when things keep failing')} desc={t('One message a day in the main Bot\'s chat when failures in the last 24 hours reach the threshold.')}>
          <Switch label={t('Daily digest')} checked={digest.enabled} onChange={(v) => void save({ healthDigest: { ...digest, enabled: v } })} />
        </SettingRow>
        <SettingRow setting="rawhealth.digest-threshold" label={t('Failures needed')}>
          {(id) => (
            <select id={id} value={digest.threshold} disabled={!digest.enabled} onChange={(e) => void save({ healthDigest: { ...digest, threshold: Number(e.target.value) } })}>
              {[...new Set([...THRESHOLDS, digest.threshold])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          )}
        </SettingRow>
      </Sec>
    </>
  )
}
