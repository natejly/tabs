import { DEFAULT_SNOOZE_PRESETS, MAX_SNOOZE_PRESETS, parseSnoozePresets, snoozeLabel, WEEKDAYS } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select, Switch } from '../../ui'
import { schemaPatch } from '../SchemaSettings'
import { t } from '../../../../shared/i18n'

const DAY_CHOICES = [0, 1, 2, 3, 5, 7, 14, 30, 60, 90]
const KINDS = [{ value: 'in', get label() { return t('After a length of time') } }, { value: 'today', get label() { return t('Today at') } }, { value: 'tomorrow', get label() { return t('Tomorrow at') } }, ...WEEKDAYS.map((d, i) => ({ value: String(i), label: `Next ${d} at` }))]
const UNITS = [{ value: '1', get label() { return t('Minutes') } }, { value: '60', get label() { return t('Hours') } }, { value: '1440', get label() { return t('Days') } }]

/** A preset spec as the editor's fields. */
export function specFields(spec: string): { kind: string; amount: number; unit: string; time: string } {
  const p = spec.split(':')
  if (p[0] === 'in') { const n = Number(p[1]); const unit = n % 1440 === 0 ? 1440 : n % 60 === 0 ? 60 : 1; return { kind: 'in', amount: n / unit, unit: String(unit), time: '09:00' } }
  return { kind: p[1]!, amount: 1, unit: '60', time: `${p[2]}:${p[3]}` }
}
export const specOf = (f: { kind: string; amount: number; unit: string; time: string }): string => (f.kind === 'in' ? `in:${Math.max(1, Math.min(99_999, Math.round(f.amount * Number(f.unit))))}` : `at:${f.kind}:${/^\d\d:\d\d$/.test(f.time) ? f.time : '09:00'}`)

/** Settings > Coding > Sessions: the snooze menu's presets, automatic settling, and the list order. All are the claude-code plugin's settings. */
export function ThreadsSettings() {
  const [presets, setPresets] = useState<string[]>(DEFAULT_SNOOZE_PRESETS)
  const [days, setDays] = useState(7)
  const [merge, setMerge] = useState(true)
  const [keep, setKeep] = useState(false)
  const [sort, setSort] = useState('updated')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    void api.settings().then((s) => {
      const c = s.plugins?.['claude-code']
      setPresets(parseSnoozePresets(c?.snoozePresets)); setDays(typeof c?.autoSettleDays === 'number' ? c.autoSettleDays : 7); setMerge(c?.autoSettleOnMerge !== false); setKeep(c?.autoSettleKeepPrs === true); setSort(c?.sessionSort === 'created' || c?.sessionSort === 'manual' ? c.sessionSort : 'updated')
    }).catch(() => {})
  }, [])
  const put = async (key: string, v: string | number | boolean, undo: () => void) => {
    setErr(null)
    try { await api.patchSettings(schemaPatch('claude-code', key, v)) } catch (e) { undo(); setErr(errText(e)) }
  }
  const savePresets = (next: string[]) => { const was = presets; setPresets(next); void put('snoozePresets', JSON.stringify(next), () => setPresets(was)) }
  const dayOptions = [...new Set([...DAY_CHOICES, days])].sort((a, b) => a - b).map((d) => ({ value: String(d), label: d === 0 ? 'Never' : `${d} ${d === 1 ? 'day' : 'days'}` }))
  return (
    <section className="stack gap-3" aria-label={t('Sessions list')} data-testid="threads-settings">
      <h3 className="code-group">{t('Sessions list')}</h3>
      <SettingRow setting="coding.session-sort" label={t('Sort sessions by')} desc={t('The Sessions list orders by last activity, or by when each session was created.')}>
        <Select label={t('Sort sessions by')} value={sort} options={[{ value: 'updated', label: t('Last activity') }, { value: 'created', label: t('Created') }, { value: 'manual', label: t('Custom order') }]} onChange={(v) => { const was = sort; setSort(v); void put('sessionSort', v, () => setSort(was)) }} />
      </SettingRow>
      <SettingRow setting="coding.auto-settle-days" label={t('Settle idle sessions after')} desc={t('A finished session nobody has touched for this long moves to Settled by itself, even with Tabs closed. Running sessions and ones waiting for you are never settled.')}>
        <Select label={t('Settle idle sessions after')} value={String(days)} options={dayOptions} onChange={(v) => { const was = days; setDays(Number(v)); void put('autoSettleDays', Number(v), () => setDays(was)) }} />
      </SettingRow>
      <SettingRow setting="coding.auto-settle-merge" label={t('Settle when its pull request merges or closes')} desc={t('The session moves to Settled once its pull request is merged or closed.')}>
        <Switch checked={merge} label={t('Settle when its pull request merges or closes')} onChange={(v) => { const was = merge; setMerge(v); void put('autoSettleOnMerge', v, () => setMerge(was)) }} />
      </SettingRow>
      <SettingRow setting="coding.auto-settle-keep-prs" label={t('Keep sessions that have a pull request')} desc={t('Idle settling skips a session that has a pull request. A merged or closed one still settles when the switch above is on.')}>
        <Switch checked={keep} label={t('Keep sessions that have a pull request')} onChange={(v) => { const was = keep; setKeep(v); void put('autoSettleKeepPrs', v, () => setKeep(was)) }} />
      </SettingRow>
      <SettingRow setting="coding.snooze-presets" label={t('Snooze presets')} desc={`The choices in a session's Snooze menu, up to ${MAX_SNOOZE_PRESETS}. Custom and Indefinitely are always there.`}>
        <Button variant="ghost" size="sm" onClick={() => savePresets(DEFAULT_SNOOZE_PRESETS)}>{t('Reset')}</Button>
      </SettingRow>
      {presets.map((sp, i) => {
        const f = specFields(sp)
        const set = (patch: Partial<typeof f>) => savePresets(presets.map((x, j) => (j === i ? specOf({ ...f, ...patch }) : x)))
        return (
          <div key={`${i}:${sp}`} className="row gap" data-preset={sp}>
            <span className="grow">{snoozeLabel(sp)}</span>
            <Select label={`Preset ${i + 1} kind`} value={f.kind} options={KINDS} onChange={(kind) => set({ kind })} />
            {f.kind === 'in'
              ? <><input className="input tnum" type="number" min={1} aria-label={`Preset ${i + 1} amount`} defaultValue={f.amount} key={sp} onBlur={(e) => { const n = Number(e.target.value); if (n >= 1 && n !== f.amount) set({ amount: n }) }} style={{ width: 72 }} /><Select label={`Preset ${i + 1} unit`} value={f.unit} options={UNITS} onChange={(unit) => set({ unit })} /></>
              : <input className="input" type="time" aria-label={`Preset ${i + 1} time`} defaultValue={f.time} key={sp} onBlur={(e) => { if (e.target.value && e.target.value !== f.time) set({ time: e.target.value }) }} />}
            <Button variant="ghost" size="sm" className="icon" icon="trash" aria-label={`Remove preset ${snoozeLabel(sp)}`} onClick={() => savePresets(presets.filter((_, j) => j !== i))} />
          </div>
        )
      })}
      <div><Button variant="ghost" size="sm" icon="plus" disabled={presets.length >= MAX_SNOOZE_PRESETS} onClick={() => savePresets([...presets, 'in:30'])}>{t('Add preset')}</Button></div>
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
