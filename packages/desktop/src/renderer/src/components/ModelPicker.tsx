import { emit } from '../lib/bus'
import { t } from '../../../shared/i18n'

/** One model from a fixed list of usable models. A stored id outside the list stays selected as "(not connected)" so a saved setting never changes silently. */
export interface ModelPickerOption {
  id: string
  label: string
  /** Short text after the name: who pays for this row. */
  tag?: string
}

type Groups = readonly { label: string; options: readonly ModelPickerOption[] }[]

/** `empty`: groups were given and none holds a model (the "none"/default options do not count). `currentLabel`: set for a stored value outside the list. */
export function pickerState(value: string, options: readonly ModelPickerOption[], groups?: Groups, nameOf?: (id: string) => string | undefined) {
  const flat = [...options, ...(groups ?? []).flatMap((g) => g.options)]
  const known = !value || flat.some((o) => o.id === value)
  return { known, empty: !!groups && !groups.some((g) => g.options.length), currentLabel: known ? undefined : `${nameOf?.(value) ?? value} (not connected)` }
}

export function ModelPicker({ id, label, value, options, groups, onChange, nameOf, saysOff }: {
  id?: string
  label: string
  value: string
  options: readonly ModelPickerOption[]
  groups?: Groups
  onChange(id: string): void
  /** Friendly name for a stored id that is no longer usable. */
  nameOf?(id: string): string | undefined
  /** The page around it says a stored model is not connected, so the picker shows only its name. */
  saysOff?: boolean
}) {
  const flat = [...options, ...(groups ?? []).flatMap((g) => g.options)]
  const { known, empty, currentLabel } = pickerState(value, options, groups, nameOf)
  const text = (o: ModelPickerOption) => `${o.label}${o.tag ? ` · ${o.tag}` : ''}`
  const row = (o: ModelPickerOption) => <option key={o.id} value={o.id}>{text(o)}</option>
  const select = (
    <select id={id} aria-label={label} title={known ? text(flat.find((o) => o.id === value) ?? { id: value, label: value }) : currentLabel} value={value} onChange={(e) => onChange(e.target.value)}>
      {!known ? <option value={value}>{saysOff ? nameOf?.(value) ?? value : currentLabel}</option> : null}
      {options.map(row)}
      {groups?.map((g) => <optgroup key={g.label} label={g.label}>{g.options.map(row)}</optgroup>)}
    </select>
  )
  if (!empty) return select
  return <span className="row gap">{select}<button type="button" className="link-btn" onClick={() => emit('navigate', 'settings:models')}>{t('Connect a model provider')}</button></span>
}
