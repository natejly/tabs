import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { formatUsd } from '../lib/format'
import { Switch, Button } from '../ui'
import { Sec, type Save } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

const PRESETS = [5, 10, 25, 50, 100]

/** A daily dollar limit picked from presets; the current value stays in the list when it is not one of them. */
function LimitSelect({ id, value, label, onPick }: { id: string; value: number; label: string; onPick(n: number): void }) {
  const list = value === 0 || PRESETS.includes(value) ? PRESETS : [...PRESETS, value].sort((a, b) => a - b)
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onPick(Number(e.target.value))}>
      <option value={0}>{t('No limit')}</option>
      {list.map((n) => <option key={n} value={n}>{`$${n} a day`}</option>)}
    </select>
  )
}

/** Models > Spending: today's total with a way into the usage view, the daily limits, and what happens at the limit. */
export function Spending({ save, onUsage }: { save: Save; onUsage(): void }) {
  const { settings, agents } = useApp()
  const sb = settings.budget
  const [today, setToday] = useState<number | null>(null)
  useEffect(() => { api.usage(1).then((d) => setToday(d.today.total)).catch(() => setToday(null)) }, [])
  const bots = agents.filter((a) => a.kind === 'bot' && !a.archived).length
  return (
    <Sec title={t('Spending')}>
      {/* Every model now runs on a plan or locally ($0 per call), so these dollar limits cannot trip until something is billed per token. Say so instead of promising a stop. */}
      <p className="hint" role="note">{t('These limits count dollars of per-token billing. The Claude plan, the ChatGPT login and local models are not billed per token, so today nothing counts toward them and they will not stop a Bot.')}</p>
      <SettingRow setting="usage.details" label={t('Today')} desc={today === null ? t('Spend by day, Bot, model and plan.') : `${formatUsd(today)} across ${bots} ${bots === 1 ? 'Bot' : 'Bots'}.`}>
        <Button type="button" onClick={onUsage} size="sm">{t('See usage')}</Button>
      </SettingRow>
      <SettingRow setting="usage.cap-total" label={t('Daily limit, all Bots')} desc={t('Once Bots together spend this much in a day, they stop (or you get a warning, below).')}>
        {(id) => <LimitSelect id={id} label={t('Daily limit, all Bots')} value={sb.dailyUsdTotal} onPick={(n) => void save({ budget: { ...sb, dailyUsdTotal: n } })} />}
      </SettingRow>
      <SettingRow setting="usage.cap-per-bot" label={t('Daily limit, each Bot')} desc={t('The same limit for every Bot. Each Bot\'s settings show it.')}>
        {(id) => <LimitSelect id={id} label={t('Daily limit, each Bot')} value={sb.dailyUsdPerBot} onPick={(n) => void save({ budget: { ...sb, dailyUsdPerBot: n } })} />}
      </SettingRow>
      <SettingRow setting="usage.hard-stop" label={t('Stop at the limit')} desc={t('When off, Bots keep going and you get a warning.')}>
        <Switch checked={sb.hardStop} label={t('Stop at the limit')} onChange={(v) => void save({ budget: { ...sb, hardStop: v } })} />
      </SettingRow>
    </Sec>
  )
}
