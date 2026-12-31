/*
 * MIT-licensed parts (THIRD_PARTY_NOTICES.md); sources:
 *   packages/core/src/CheckboxInput/CheckboxInput.tsx   native input[type=checkbox], `indeterminate` set on the DOM node (no aria-checked="mixed"), whole row is the label
 *   packages/core/src/Switch/Switch.tsx                 native input[type=checkbox] with role="switch"
 *   packages/core/src/RadioList/RadioList.tsx, RadioListItem.tsx   role="radiogroup" over native radios sharing a name: the browser supplies roving Tab stop and arrow keys
 * Changes: React 18 (`forwardRef`, callback ref for `indeterminate`), no optimistic or async value, no touch press tracking, the 24 px hit target is a transparent native input
 * stretched over a 16 px drawn box, skin is ui/primitives.css. See THIRD_PARTY_NOTICES.md.
 */
import { forwardRef, useCallback, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { Icon } from '../components/icons'
import { cx, mergeRefs } from './util'

type Native = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'checked' | 'type' | 'value' | 'size'>

/**
 * Checkbox with a visible label: 16px box in a 24px hit area, a 32px row that clicks anywhere. `indeterminate` shows the mixed state for a parent of partly selected children.
 * @example
 * <Checkbox checked={all} indeterminate={some && !all} onChange={setAll} label="Select all" />
 */
export const Checkbox = forwardRef<HTMLInputElement, Native & { checked: boolean; indeterminate?: boolean; onChange: (checked: boolean) => void; /** Visible label and accessible name. */ label: ReactNode }>(function Checkbox({ checked, indeterminate, onChange, label, className, disabled, ...rest }, ref) {
  const mixed = useCallback((el: HTMLInputElement | null) => { if (el) el.indeterminate = !!indeterminate }, [indeterminate])
  return (
    <label className={cx('ui-row', className)} data-disabled={disabled || undefined}>
      <span className="ui-hit">
        <input {...rest} ref={mergeRefs(ref, mixed)} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="ui-box ui-check" aria-hidden="true">{indeterminate ? <Icon name="minus" size={12} /> : checked && <Icon name="check" size={12} />}</span>
      </span>
      <span className="ui-row-label">{label}</span>
    </label>
  )
})

/**
 * On/off switch for a setting: 32 by 20 track in a 32 by 24 hit area. `label` is the accessible name; it shows beside the switch only with `showLabel`.
 * @example
 * <Switch checked={on} onChange={setOn} label="Notifications" />
 */
export const Switch = forwardRef<HTMLInputElement, Native & { checked: boolean; onChange: (checked: boolean) => void; /** Accessible name. */ label: string; /** Draw the label in a 32px row beside the switch. */ showLabel?: boolean }>(function Switch({ checked, onChange, label, showLabel, className, disabled, ...rest }, ref) {
  const sw = (
    <span className="ui-hit sw">
      <input {...rest} ref={ref} type="checkbox" role="switch" aria-checked={checked} aria-label={showLabel ? undefined : label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="ui-box ui-track" aria-hidden="true"><i /></span>
    </span>
  )
  return showLabel ? <label className={cx('ui-row ui-switch', className)} data-disabled={disabled || undefined}>{sw}<span className="ui-row-label">{label}</span></label> : <span className={cx('ui-switch', className)} data-disabled={disabled || undefined}>{sw}</span>
})

/**
 * Pick-one list: a radio group over native radios, so Tab lands on the chosen option and the arrow keys move and choose. Each row is 32px with a 24px hit area; `desc` adds a line under the label for a choice that needs explaining.
 * @example
 * <RadioGroup label="Sync" value={mode} options={[{ value: 'auto', label: 'Automatic' }, { value: 'manual', label: 'Manual' }]} onChange={setMode} />
 */
export function RadioGroup<T extends string>({ label, value, options, onChange, disabled, className }: {
  /** Accessible name of the group. */
  label: string
  value: T
  options: { value: T; label: ReactNode; desc?: ReactNode; disabled?: boolean }[] | readonly T[]
  onChange: (v: T) => void
  disabled?: boolean
  className?: string
}) {
  const name = useId()
  const opts = (options as unknown[]).map((o) => (typeof o === 'string' ? { value: o as T, label: o as ReactNode } : o) as { value: T; label: ReactNode; desc?: ReactNode; disabled?: boolean })
  return (
    <div className={cx('ui-radios', className)} role="radiogroup" aria-label={label}>
      {opts.map((o, i) => (
        <label key={o.value} className={cx('ui-row', !!o.desc && 'has-desc')} data-disabled={disabled || o.disabled || undefined}>
          <span className="ui-hit">
            <input type="radio" name={name} value={o.value} checked={o.value === value} disabled={disabled || o.disabled} onChange={() => onChange(o.value)} {...(o.desc ? { 'aria-labelledby': `${name}-${i}`, 'aria-describedby': `${name}-${i}d` } : {})} />
            <span className="ui-box ui-radio" aria-hidden="true"><i /></span>
          </span>
          <span className="ui-row-label">{o.desc ? <><span id={`${name}-${i}`}>{o.label}</span><span className="ui-row-desc" id={`${name}-${i}d`}>{o.desc}</span></> : o.label}</span>
        </label>
      ))}
    </div>
  )
}
