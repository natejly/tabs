import { useCallback, useEffect, useState } from 'react'
import { req } from '../../api'
import { useApp } from '../../context'
import { ErrorBanner, Sec, type Save } from '../../pages/common'
import { SettingRow, rowShown } from '../../pages/settingRow'
import { Switch } from '../../ui'
import { SchemaSettings } from '../SchemaSettings'

const CHECK_HOURS = [1, 2, 3, 4, 6, 12]

/** Background check-ins that leave a note in the Inbox.  */
export function ProactiveCheckins({ saveSettings }: { saveSettings: Save }) {
  const { devMode } = useApp()
  type Cfg = { enabled: boolean; everyHours: number; idleCheckin: boolean }
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [ran, setRan] = useState<string | null>(null)
  const load = useCallback(() => { setErr(null); req<Cfg>('GET', '/api/proactive/config').then(setCfg).catch(setErr) }, [])
  useEffect(() => { load() }, [load])
  if (!cfg) return <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
  const save = (next: Cfg) => {
    const prev = cfg
    setCfg(next); setErr(null)
    req<Cfg>('PUT', '/api/proactive/config', next).then(setCfg).catch((e) => { setCfg(prev); setErr(e) })
  }
  const run = () => { setRan('Checking…'); req<{ published: number }>('POST', '/api/proactive/sweep').then((r) => setRan(r.published ? `Added ${r.published} to your Inbox` : 'Nothing new')).catch((e) => { setRan(null); setErr(e) }) }
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <SettingRow setting="routines.proactive" label="Proactive check-ins" desc="Now and then your Bot looks at your mail, calendar and tasks and leaves a note in the Inbox when something needs you. It never sends or books anything.">
        <Switch checked={cfg.enabled} label="Proactive check-ins" onChange={(enabled) => save({ ...cfg, enabled })} />
      </SettingRow>
      <SettingRow setting="routines.proactive-every" label="Check every" desc="How often it looks.">
        {(id) => (
          <select id={id} aria-label="Check every" value={cfg.everyHours} disabled={!cfg.enabled} onChange={(e) => save({ ...cfg, everyHours: Number(e.target.value) })}>
            {(CHECK_HOURS.includes(cfg.everyHours) ? CHECK_HOURS : [cfg.everyHours, ...CHECK_HOURS]).map((h) => <option key={h} value={h}>{h === 1 ? '1 hour' : `${h} hours`}</option>)}
          </select>
        )}
      </SettingRow>
      {cfg.enabled && <SchemaSettings id="proactive" save={saveSettings} setting="routines.proactive-schema" />}
      {rowShown('routines.run-now', devMode) && (
        <SettingRow setting="routines.run-now" label="Run a check now" desc={ran ?? 'Runs one check immediately.'}>
          <button className="btn" disabled={!cfg.enabled || ran === 'Checking…'} onClick={run}>Run now</button>
        </SettingRow>
      )}
    </>
  )
}

/** Notifications › Proactive check-ins. */
export function ProactiveSec({ save }: { save: Save }) {
  return <Sec title="Proactive check-ins"><ProactiveCheckins saveSettings={save} /></Sec>
}
