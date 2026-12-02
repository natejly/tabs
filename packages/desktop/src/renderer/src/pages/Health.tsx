import { useCallback, useEffect, useState } from 'react'
import { useViewActive } from '../components/KeepAlive'
import { api } from '../api'
import { useApp } from '../context'
import { formatUptime, groupBySurface, levelBadge, type HealthSummary } from '../lib/health'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec, type Save } from './common'
import { Switch } from '../ui'

const THRESHOLDS = [1, 3, 5, 10, 25, 50]

/** Recent errors grouped by surface; shared by Logs (Dev mode) and the plain-mode "Needs attention" block. */
function ErrorGroups({ recent }: { recent: HealthSummary['recent'] }) {
  return (
    <>
      {groupBySurface(recent).map((g) => (
          <div key={g.surface}>
            <p><span className={`badge ${levelBadge(g.worst)}`}>{g.worst}</span> {g.surface} ({g.rows.length})</p>
            <ul className="list">
              {g.rows.map((r, i) => (
                <li key={`${r.ts}${i}`} className="list-item">
                  <span className={`badge ${levelBadge(r.level)}`}>{r.level}</span> <span className="hint">{new Date(r.ts).toLocaleTimeString()} {r.scope}</span> {r.msg}
                </li>
              ))}
            </ul>
          </div>
      ))}
    </>
  )
}

/** General, plain mode: what went wrong lately, where health links land. Renders nothing while there is nothing to show. */
export function NeedsAttention() {
  const [s, setS] = useState<HealthSummary | null>(null)
  const viewActive = useViewActive()
  useEffect(() => {
    const load = () => { if (!document.hidden) api.healthSummary().then(setS).catch(() => {}) }
    load()
    if (!viewActive) return
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [viewActive])
  if (!s || (!s.recent.length && !s.stuckJobs.length && !s.googleInvalid?.length)) return null
  return (
    <Sec title="Needs attention" setting="health.attention">
      {s.googleInvalid?.map((e) => <p key={e} className="hint">Google needs a sign-in for {e}. Reconnect it under Connections.</p>)}
      {s.stuckJobs.map((j) => <p key={j.id} className="hint">Stuck {j.kind}: {j.title} (since {new Date(j.since).toLocaleString()})</p>)}
      <ErrorGroups recent={s.recent} />
    </Sec>
  )
}

/** Dev mode, Raw health: what went wrong in the last 24 h, from GET /api/health/summary. */
export function HealthPage({ save }: { save: Save }) {
  const { settings } = useApp()
  const viewActive = useViewActive()
  const [s, setS] = useState<HealthSummary | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { setErr(null); api.healthSummary().then(setS).catch(setErr) }, [])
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
      <Sec title="Raw health" setting="rawhealth.summary" actions={<button className="btn sm" onClick={load}>Refresh</button>}>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {s && (
          <>
            {stat('Crashes (24 h)', s.crashes)}
            {stat('Failed background wakes', s.failedWakes)}
            {stat('Stuck jobs', s.stuckJobs.length)}
            {stat('Failed sends', s.failedSends)}
            {stat('Failed pushes', s.failedPushes)}
            {stat('Reconnects since start', s.reconnects, false)}
            <SettingRow label="Server up for"><span className="badge">{formatUptime(s.uptimeMs)}</span></SettingRow>
            {s.googleInvalid?.map((e) => <p key={e} className="hint">Google needs a sign-in for {e}. Reconnect it in Apps → Google Workspace.</p>)}
            {s.stuckJobs.map((j) => <p key={j.id} className="hint">Stuck {j.kind}: {j.title} (since {new Date(j.since).toLocaleString()})</p>)}
          </>
        )}
      </Sec>
      <Sec title="Errors by surface" setting="rawhealth.errors">
        {s && !s.recent.length && <p className="hint">No recent errors</p>}
        {s && <ErrorGroups recent={s.recent} />}
      </Sec>
      <Sec title="Daily digest">
        <SettingRow setting="rawhealth.digest" label="Tell me when things keep failing" desc="One inbox item a day when failures in the last 24 hours reach the threshold.">
          <Switch label="Daily digest" checked={digest.enabled} onChange={(v) => void save({ healthDigest: { ...digest, enabled: v } })} />
        </SettingRow>
        <SettingRow setting="rawhealth.digest-threshold" label="Failures needed">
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
