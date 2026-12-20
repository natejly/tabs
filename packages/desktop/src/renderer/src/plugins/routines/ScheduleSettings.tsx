import { useCallback, useEffect, useState } from 'react'
import { req } from '../../api'
import { useApp } from '../../context'
import { ErrorBanner, Sec, type Save } from '../../pages/common'
import { SettingRow, rowShown } from '../../pages/settingRow'
import { Switch, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

const CHECK_HOURS = [1, 2, 3, 4, 6, 12]

/** Background check-ins: a plain chat message from the Bot, off until the owner turns it on. */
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
  const run = () => { setRan('Checking…'); req<{ published: number }>('POST', '/api/proactive/sweep').then((r) => setRan(r.published ? `Messaged you about ${r.published} ${r.published === 1 ? 'thing' : 'things'}` : 'Nothing new')).catch((e) => { setRan(null); setErr(e) }) }
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <SettingRow setting="routines.proactive" label={t('Check-ins')} desc={`Off by default. When on, your Bot reads your mail, calendar and tasks every ${cfg.everyHours === 1 ? 'hour' : `${cfg.everyHours} hours`} and messages you in its chat when something looks like it needs you, then you answer in words. It never sends or books anything on its own.`}>
        <Switch checked={cfg.enabled} label={t('Check-ins')} onChange={(enabled) => save({ ...cfg, enabled })} />
      </SettingRow>
      <SettingRow label={t('Check every')} desc={t('How often it looks.')}>
        {(id) => (
          <select id={id} aria-label={t('Check every')} value={cfg.everyHours} disabled={!cfg.enabled} onChange={(e) => save({ ...cfg, everyHours: Number(e.target.value) })}>
            {(CHECK_HOURS.includes(cfg.everyHours) ? CHECK_HOURS : [cfg.everyHours, ...CHECK_HOURS]).map((h) => <option key={h} value={h}>{h === 1 ? t('1 hour') : `${h} hours`}</option>)}
          </select>
        )}
      </SettingRow>
      {rowShown('routines.run-now', devMode) && (
        <SettingRow setting="routines.run-now" label={t('Run a check now')} desc={ran ?? t('Runs one check immediately.')}>
          <Button disabled={!cfg.enabled || ran === 'Checking…'} onClick={run}>{t('Run now')}</Button>
        </SettingRow>
      )}
    </>
  )
}

/** Notifications › Proactive check-ins. */
export function ProactiveSec({ save }: { save: Save }) {
  return <Sec title={t('Check-ins')}><ProactiveCheckins saveSettings={save} /></Sec>
}
