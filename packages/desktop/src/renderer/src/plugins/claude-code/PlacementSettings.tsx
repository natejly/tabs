import { useEffect, useState } from 'react'
import type { CodePlacement, PlacementComputer, PlacementProfile } from '@tabs/protocol'
import { errText } from '../../api'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button, Field, Segmented, Skeleton, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'
import { codeApi, type PlacementView } from './api'
import { useCodeMachines } from './useCodeMachines'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const LIMITS = [1, 2, 3, 4, 6, 8, 12, 16, 24]

/** The list as shown: the profile's own order, then computers it does not name yet. */
export function rankedComputers(p: PlacementProfile, ids: readonly string[]): PlacementComputer[] {
  return [...p.computers, ...ids.filter((id) => !p.computers.some((c) => c.id === id)).map((id) => ({ id }))]
}
export function moved<T>(l: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by
  if (to < 0 || to >= l.length) return [...l]
  const out = [...l]
  ;[out[from], out[to]] = [out[to]!, out[from]!]
  return out
}

/** Settings > Serving: which computer a coding session runs on when nobody picks one. */
export function PlacementSettings() {
  const { machines } = useCodeMachines()
  const [view, setView] = useState<PlacementView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => { codeApi.placement().then(setView).catch((e) => setErr(errText(e))) }, [])
  if (!view) return <Sec title={t('Computers for coding')} setting="devices.load-balancing">{err ? <Banner kind="error">{err}</Banner> : <Skeleton />}</Sec>
  const p = view.placement
  const save = (next: CodePlacement) => { setErr(null); setView({ ...view, placement: next }); codeApi.putPlacement(next).then(setView).catch((e) => { setErr(errText(e)); setView(view) }) }
  const cur = p.profiles.find((x) => x.id === (shown ?? view.activeId)) ?? p.profiles[0]!
  const patch = (o: Partial<PlacementProfile>) => save({ ...p, profiles: p.profiles.map((x) => (x.id === cur.id ? { ...x, ...o } : x)) })
  const list = rankedComputers(cur, machines.map((m) => m.id))
  const set = (id: string, o: Partial<PlacementComputer>) => patch({ computers: list.map((c) => { const n = c.id === id ? { ...c, ...o } : c; return { id: n.id, ...(n.max ? { max: n.max } : {}), ...(n.never ? { never: true as const } : {}) } }) })
  const add = () => {
    const id = crypto.randomUUID()
    save({ ...p, profiles: [...p.profiles, { id, name: t('Overnight'), pick: cur.pick, computers: cur.computers, hours: { days: [0, 1, 2, 3, 4, 5, 6], from: '22:00', to: '07:00' } }] })
    setShown(id)
  }
  const remove = async () => {
    if (!(await askConfirm({ title: t('Delete the profile {name}?', { name: cur.name }), danger: true }))) return
    setShown(null)
    save({ ...p, active: p.active === cur.id ? 'auto' : p.active, profiles: p.profiles.filter((x) => x.id !== cur.id) })
  }
  const activeName = p.profiles.find((x) => x.id === view.activeId)?.name ?? ''
  return (
    <Sec title={t('Computers for coding')} setting="devices.load-balancing">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <SettingRow label={t('Choose a computer for new sessions')} desc={t('Among the computers that have the project. One you or a Bot names is always used.')}>
        <Switch checked={p.on} label={t('Choose a computer for new sessions')} onChange={(on) => save({ ...p, on })} />
      </SettingRow>
      {p.on && <>
        <SettingRow label={t('Load profile')} desc={t('In use now: {name}', { name: activeName })}>
          <select aria-label={t('Load profile')} value={p.active} onChange={(e) => save({ ...p, active: e.target.value })}>
            <option value="auto">{t('By time of day')}</option>
            {p.profiles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </SettingRow>
        <SettingRow label={t('Edit')}>
          <div className="row">
            <select aria-label={t('Profile to edit')} value={cur.id} onChange={(e) => setShown(e.target.value)}>{p.profiles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <Button size="sm" icon="plus" onClick={add}>{t('Add a profile')}</Button>
          </div>
        </SettingRow>
        <Field label={t('Name')}>{(id) => <input id={id} key={cur.id} defaultValue={cur.name} maxLength={60} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== cur.name) patch({ name }) }} />}</Field>
        <SettingRow label={t('How to choose')} desc={cur.pick === 'order' ? t('Fills the first computer to its limit, then the next.') : t('Uses the least busy computer that has room.')}>
          <Segmented label={t('How to choose')} value={cur.pick} options={[{ value: 'order', label: t('In order') }, { value: 'spread', label: t('Least busy') }]} onChange={(v) => patch({ pick: v as PlacementProfile['pick'] })} />
        </SettingRow>
        <ol className="place-list" data-testid="place-list">
          {list.map((c, i) => {
            const name = machines.find((m) => m.id === c.id)?.label ?? t('A computer that is no longer linked')
            const n = view.running[c.id] ?? 0
            return (
              <li key={c.id} className="row" data-testid="place-row">
                <span className="hint">{i + 1}</span>
                <span className="grow truncate">{name}{n > 0 && <span className="hint"> · {t('{n} running', { n })}</span>}</span>
                <select aria-label={t('Limit on {name}', { name })} value={c.never ? 'never' : c.max ?? ''} onChange={(e) => { const v = e.target.value; set(c.id, v === 'never' ? { never: true, max: undefined } : { never: undefined, max: v ? Number(v) : undefined }) }}>
                  <option value="">{t('No limit')}</option>
                  {[...new Set([...LIMITS, ...(c.max ? [c.max] : [])])].sort((a, b) => a - b).map((x) => <option key={x} value={x}>{x === 1 ? t('1 session') : t('{x} sessions', { x })}</option>)}
                  <option value="never">{t('Only when I pick it')}</option>
                </select>
                <Button variant="ghost" size="sm" className="icon" icon="chevronUp" aria-label={t('Move {name} up', { name })} disabled={i === 0} onClick={() => patch({ computers: moved(list, i, -1) })} />
                <Button variant="ghost" size="sm" className="icon" icon="chevronDown" aria-label={t('Move {name} down', { name })} disabled={i === list.length - 1} onClick={() => patch({ computers: moved(list, i, 1) })} />
              </li>
            )
          })}
        </ol>
        {cur.hours && <>
          <SettingRow label={t('Days')}>
            <div className="row">{DAYS.map((d, i) => <Button key={d} size="sm" variant={cur.hours!.days.includes(i) ? 'primary' : 'ghost'} aria-pressed={cur.hours!.days.includes(i)} onClick={() => { const days = cur.hours!.days.includes(i) ? cur.hours!.days.filter((x) => x !== i) : [...cur.hours!.days, i].sort(); if (days.length) patch({ hours: { ...cur.hours!, days } }) }}>{t(d)}</Button>)}</div>
          </SettingRow>
          <SettingRow label={t('Hours')} desc={t('On the clock of the computer that runs Tabs.')}>
            <div className="row">
              {(['from', 'to'] as const).map((k) => <select key={k} aria-label={k === 'from' ? t('From') : t('To')} value={cur.hours![k]} onChange={(e) => patch({ hours: { ...cur.hours!, [k]: e.target.value } })}>{[...new Set([...TIMES, cur.hours![k]])].sort().map((x) => <option key={x}>{x}</option>)}</select>)}
              <Button size="sm" variant="danger" onClick={() => void remove()}>{t('Delete')}</Button>
            </div>
          </SettingRow>
        </>}
      </>}
    </Sec>
  )
}
