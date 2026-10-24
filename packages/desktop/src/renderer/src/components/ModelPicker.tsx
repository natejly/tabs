/** One model from a fixed list. Disabled rows stay visible. A stored id outside the list is shown and cannot be re-picked as free text. */
export interface ModelPickerOption {
  id: string
  label: string
  disabled?: boolean
  reason?: string
}

export function ModelPicker({ id, label, value, options, onChange }: {
  id?: string
  label: string
  value: string
  options: readonly ModelPickerOption[]
  onChange(id: string): void
}) {
  const known = options.some((o) => o.id === value)
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {!known && value ? <option value={value}>{value}</option> : null}
      {options.map((o) => (
        <option key={o.id} value={o.id} disabled={o.disabled}>
          {o.label}{o.disabled && o.reason ? ` — ${o.reason}` : ''}
        </option>
      ))}
    </select>
  )
}
