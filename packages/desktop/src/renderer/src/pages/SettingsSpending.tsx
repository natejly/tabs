import { useApp } from '../context'
import { Switch } from '../ui'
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

/** Usage: the daily limits and what happens at them. */
export function Spending({ save }: { save: Save }) {
  const { settings } = useApp()
  const sb = settings.budget
  return (
    <Sec title={t('Spending limits')}>
      <p className="hint" role="note">{t('Limits count per-token billing. Plans and local models do not count.')}</p>
      <SettingRow setting="usage.cap-total" label={t('Daily limit, all Bots')} desc={t('Bots stop, or warn, after this much in a day.')}>
        {(id) => <LimitSelect id={id} label={t('Daily limit, all Bots')} value={sb.dailyUsdTotal} onPick={(n) => void save({ budget: { ...sb, dailyUsdTotal: n } })} />}
      </SettingRow>
      <SettingRow setting="usage.cap-per-bot" label={t('Daily limit, each Bot')} desc={t('The same limit for every Bot.')}>
        {(id) => <LimitSelect id={id} label={t('Daily limit, each Bot')} value={sb.dailyUsdPerBot} onPick={(n) => void save({ budget: { ...sb, dailyUsdPerBot: n } })} />}
      </SettingRow>
      <SettingRow setting="usage.hard-stop" label={t('Stop at the limit')} desc={t('Off means only a warning.')}>
        <Switch checked={sb.hardStop} label={t('Stop at the limit')} onChange={(v) => void save({ budget: { ...sb, hardStop: v } })} />
      </SettingRow>
    </Sec>
  )
}
