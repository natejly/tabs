import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { formatUsd } from '../lib/format'
import { Switch } from '../ui'
import { Sec, type Save } from './common'
import { SettingRow } from './settingRow'

const PRESETS = [5, 10, 25, 50, 100]

/** A daily dollar limit picked from presets; the current value stays in the list when it is not one of them. */
function LimitSelect({ id, value, label, onPick }: { id: string; value: number; label: string; onPick(n: number): void }) {
  const list = value === 0 || PRESETS.includes(value) ? PRESETS : [...PRESETS, value].sort((a, b) => a - b)
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onPick(Number(e.target.value))}>
      <option value={0}>No limit</option>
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
    <Sec title="Spending">
      <SettingRow setting="usage.details" label="Today" desc={today === null ? 'Spend by day, Bot, model and plan.' : `${formatUsd(today)} across ${bots} ${bots === 1 ? 'Bot' : 'Bots'}.`}>
        <button type="button" className="btn sm" onClick={onUsage}>See usage</button>
      </SettingRow>
      <SettingRow setting="usage.cap-total" label="Daily limit, all Bots" desc="Once Bots together spend this much in a day, they stop (or you get a warning, below).">
        {(id) => <LimitSelect id={id} label="Daily limit, all Bots" value={sb.dailyUsdTotal} onPick={(n) => void save({ budget: { ...sb, dailyUsdTotal: n } })} />}
      </SettingRow>
      <SettingRow setting="usage.cap-per-bot" label="Daily limit, each Bot" desc="The same limit for every Bot. Each Bot's settings show it.">
        {(id) => <LimitSelect id={id} label="Daily limit, each Bot" value={sb.dailyUsdPerBot} onPick={(n) => void save({ budget: { ...sb, dailyUsdPerBot: n } })} />}
      </SettingRow>
      <SettingRow setting="usage.hard-stop" label="Stop at the limit" desc="When off, Bots keep going and you get a warning.">
        <Switch checked={sb.hardStop} label="Stop at the limit" onChange={(v) => void save({ budget: { ...sb, hardStop: v } })} />
      </SettingRow>
    </Sec>
  )
}
