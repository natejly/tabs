/** One model from a fixed list. Disabled rows stay visible. A stored id outside the list is shown and cannot be re-picked as free text. */
export interface ModelPickerOption {
  id: string
  label: string
  disabled?: boolean
  reason?: string
  /** Short text after the name: who pays for this row. */
  tag?: string
}

export function ModelPicker({ id, label, value, options, groups, onChange }: {
  id?: string
  label: string
  value: string
  options: readonly ModelPickerOption[]
  groups?: readonly { label: string; options: readonly ModelPickerOption[] }[]
  onChange(id: string): void
}) {
  const flat = [...options, ...(groups ?? []).flatMap((g) => g.options)]
  const known = flat.some((o) => o.id === value)
  const text = (o: ModelPickerOption) => `${o.label}${o.tag ? ` · ${o.tag}` : ''}${o.disabled && o.reason ? ` — ${o.reason}` : ''}`
  const row = (o: ModelPickerOption) => <option key={o.id} value={o.id} disabled={o.disabled}>{text(o)}</option>
  return (
    <select id={id} aria-label={label} title={text(flat.find((o) => o.id === value) ?? { id: value, label: value })} value={value} onChange={(e) => onChange(e.target.value)}>
      {!known && value ? <option value={value}>{value}</option> : null}
      {options.map(row)}
      {groups?.map((g) => <optgroup key={g.label} label={g.label}>{g.options.map(row)}</optgroup>)}
    </select>
  )
}
