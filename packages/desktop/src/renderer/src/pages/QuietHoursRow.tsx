import { DEFAULT_QUIET_HOURS, type QuietHours } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError } from '../context'
import { dayText } from '../lib/timeFormat'
import { Button, Switch } from '../ui'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

/** Weekday chips Monday first, named by the interface language (1 January 2024 was a Monday). */
const DAYS = [1, 2, 3, 4, 5, 6, 0].map((n, i) => ({ n, at: new Date(2024, 0, 1 + i) }))

/** Quiet hours for phone alerts: kept by the notify plugin, so the server holds pushes even with no app open. */
export function QuietHoursRow() {
  const [q, setQ] = useState<QuietHours | null>(null)
  useEffect(() => { api.quietHours().then(setQ).catch(() => setQ(null)) }, [])
  if (!q) return null
  const save = (patch: Partial<QuietHours>) => {
    const next = { ...DEFAULT_QUIET_HOURS, ...q, ...patch }
    setQ(next)
    if (next.start && next.end) api.saveQuietHours(next).catch((e) => { notifyError(e); void api.quietHours().then(setQ) })
  }
  const toggle = (n: number) => save({ days: q.days.includes(n) ? q.days.filter((d) => d !== n) : [...q.days, n] })
  return (
    <>
      <SettingRow setting="general.quiet-hours" label={t('Quiet hours')} desc={q.on ? t('Alerts wait until quiet hours end. Approvals and reminders still arrive.') : t("Off: each Bot's active hours decide when alerts wait.")}>
        <Switch checked={q.on} label={t('Quiet hours')} onChange={(on) => save({ on })} />
      </SettingRow>
      {q.on && (
        <div className="set-row quiet-when">
          <label className="row gap">{t('From')}<input type="time" className="ui-field ui-input" aria-label={t('Quiet from')} value={q.start} onChange={(e) => save({ start: e.target.value })} /></label>
          <label className="row gap">{t('to')}<input type="time" className="ui-field ui-input" aria-label={t('Quiet until')} value={q.end} onChange={(e) => save({ end: e.target.value })} /></label>
          <div className="row gap-1" role="group" aria-label={t('Days it starts')}>
            {DAYS.map(({ n, at }) => <Button key={n} size="sm" variant={q.days.includes(n) ? 'primary' : 'secondary'} aria-pressed={q.days.includes(n)} aria-label={dayText(at.getTime(), { weekday: 'long' })} onClick={() => toggle(n)}>{dayText(at.getTime(), { weekday: 'short' })}</Button>)}
          </div>
        </div>
      )}
    </>
  )
}
