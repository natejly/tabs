/*
 * MIT-licensed parts (THIRD_PARTY_NOTICES.md); sources:
 *   packages/core/src/Selector/Selector.tsx, useCombobox (Selector/hooks.ts)   select-only combobox: trigger role=combobox with aria-haspopup=listbox, aria-activedescendant on the trigger,
 *   focus stays on the trigger while the listbox is open, arrows/Home/End/Enter/Escape, typeahead jumps; the editable variant filters as you type
 *   packages/core/src/Typeahead/BaseTypeahead.tsx   filtering input + listbox wiring (aria-autocomplete=list, aria-controls, active option follows the query)
 * Changes: React 18, single value only, no async/loading/multi/virtualised rows or bottom sheet, option model is `{ value, label, disabled }`, list is a Popover (flip and shift in position.ts),
 * a value outside the options reads "Unknown (value)" and can never be typed in (Boathouse rule), skin is ui/primitives.css. See THIRD_PARTY_NOTICES.md.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '../components/icons'
import { findItemIndex } from './focus'
import { Popover } from './Popover'
import { createTypeahead, typeaheadPrefixMatch } from './typeahead'
import { cx } from './util'
import { t } from '../../../shared/i18n'

export type SelectOption = { value: string; label: string; disabled?: boolean; /** Options sharing a `group` render under that heading (keep them adjacent). */ group?: string }
const norm = (o: SelectOption[] | readonly string[]): SelectOption[] => (o as unknown[]).map((x) => (typeof x === 'string' ? { value: x, label: x } : (x as SelectOption)))
const unknownText = (v: string) => `Unknown (${v})`

function Options({ id, opts, active, value, onPick, onHover, empty }: { id: string; opts: SelectOption[]; active: number; value: string; onPick: (o: SelectOption) => void; onHover: (i: number) => void; empty?: string }) {
  useEffect(() => { document.getElementById(`${id}-o${active}`)?.scrollIntoView?.({ block: 'nearest' }) }, [id, active])
  if (!opts.length) return <div className="ui-option empty" role="option" aria-disabled="true" aria-selected="false">{empty ?? t('No match')}</div>
  const row = (o: SelectOption, i: number) => (
    <div key={o.value} id={`${id}-o${i}`} role="option" aria-selected={o.value === value} aria-disabled={o.disabled || undefined} data-active={i === active || undefined} className="ui-option"
      onPointerDown={(e) => e.preventDefault() /* keep focus on the trigger or input */} onClick={() => { if (!o.disabled) onPick(o) }} onPointerMove={() => onHover(i)}>
      <span className="ui-option-label">{o.label}</span>{o.value === value && <Icon name="check" size={14} />}
    </div>
  )
  if (!opts.some((o) => o.group)) return <>{opts.map(row)}</>
  const out: ReactNode[] = []
  for (let i = 0; i < opts.length;) { // adjacent options with the same group become one labelled group
    const g = opts[i]!.group
    const rows: ReactNode[] = []
    let j = i
    while (j < opts.length && opts[j]!.group === g) { rows.push(row(opts[j]!, j)); j++ }
    out.push(g ? <div key={`g${i}`} role="group" aria-label={g}><div className="ui-group-label" aria-hidden="true">{g}</div>{rows}</div> : <div key={`g${i}`} role="presentation">{rows}</div>)
    i = j
  }
  return <>{out}</>
}

type Common = { value: string; options: SelectOption[] | readonly string[]; onChange: (v: string) => void; /** Accessible name. */ label: string; disabled?: boolean; invalid?: boolean; id?: string; placeholder?: string; setting?: string; className?: string }

/**
 * Pick one from a known list of 2 to 8 options, no search: a 32px trigger that opens a listbox of 32px rows. Keys: Up, Down, Home, End, Enter, Space, Escape, and typing a letter jumps.
 * The value is always one of `options`; a stored value outside them shows as "Unknown (value)".
 * @example
 * <Select label="Model" value={model} options={['fast', 'balanced', 'deep']} onChange={setModel} />
 */
export function Select({ value, options, onChange, label, disabled, invalid, id, placeholder = 'Pick one…', setting, className }: Common) {
  const opts = norm(options)
  const uid = useId(), lid = id ?? uid
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const known = opts.some((o) => o.value === value)
  const shown = known ? opts.find((o) => o.value === value)!.label : value ? unknownText(value) : ''
  const skip = (i: number) => !!opts[i]?.disabled
  const show = () => { if (disabled) return; const sel = opts.findIndex((o) => o.value === value); setActive(sel >= 0 ? sel : Math.max(0, findItemIndex(opts.length, 0, 1, false, skip))); setOpen(true) }
  const pick = (o: SelectOption) => { onChange(o.value); setOpen(false); btn.current?.focus() }
  const optsRef = useRef(opts); optsRef.current = opts
  const curRef = useRef(0); curRef.current = open ? active : opts.findIndex((o) => o.value === value)
  const matchRef = useRef<(i: number) => void>(() => {})
  matchRef.current = (i) => { if (open) setActive(i); else if (opts[i]) onChange(opts[i].value) } // closed: typing changes the value, as a native select does
  const ta = useRef<ReturnType<typeof createTypeahead>>()
  ta.current ??= createTypeahead({ labels: () => optsRef.current.map((o) => o.label), current: () => curRef.current, isDisabled: (i) => !!optsRef.current[i]?.disabled, onMatch: (i) => matchRef.current(i) })
  const key = (e: KeyboardEvent) => {
    if (disabled) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return show()
      const n = findItemIndex(opts.length, active + (e.key === 'ArrowDown' ? 1 : -1), e.key === 'ArrowDown' ? 1 : -1, false, skip)
      if (n >= 0) setActive(n)
    } else if (e.key === 'Home' || e.key === 'End') {
      if (!open) return
      e.preventDefault()
      const n = e.key === 'Home' ? findItemIndex(opts.length, 0, 1, false, skip) : findItemIndex(opts.length, opts.length - 1, -1, false, skip)
      if (n >= 0) setActive(n)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!open) show(); else if (opts[active] && !opts[active]!.disabled) pick(opts[active]!)
    } else if (e.key === 'Tab') setOpen(false)
    else if (e.key.length === 1 && ta.current!.onKeyDown(e.nativeEvent)) e.preventDefault()
  }
  return (
    <>
      <button ref={btn} id={lid} type="button" role="combobox" className={cx('ui-field ui-select', className)} aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${lid}-list` : undefined}
        aria-activedescendant={open && opts.length ? `${lid}-list-o${active}` : undefined} aria-invalid={invalid || (!known && !!value) || undefined} disabled={disabled} data-setting={setting}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={key}>
        <span className={cx('ui-field-text', !shown && 'placeholder')}>{shown || placeholder}</span>
        <span className="ui-field-chev" aria-hidden="true"><Icon name="chevron" size={16} /></span>
      </button>
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} role="listbox" label={label} id={`${lid}-list`} sameWidth maxHeight={280} takeFocus={false} className="ui-menu ui-listbox">
          <Options id={`${lid}-list`} opts={opts} active={active} value={value} onPick={pick} onHover={setActive} />
        </Popover>
      )}
    </>
  )
}

/**
 * Searchable pick-one for 9 or more options or a long list: a 32px input that filters as you type. It opens on a click, Down or typing, never on focus alone; Up and Down move, Enter picks, Escape closes. The value can only ever be one of `options`, never free text;
 * a stored value outside them shows as "Unknown (value)".
 * @example
 * <Combobox label="Timezone" value={tz} options={zones} onChange={setTz} />
 */
export function Combobox({ value, options, onChange, label, disabled, invalid, id, placeholder = 'Pick one…', setting, className, unknownLabel = unknownText }: Common & { /** Text for a stored value that is not in the list. Default `Unknown (value)`. */ unknownLabel?: (v: string) => string }) {
  const opts = norm(options)
  const uid = useId(), lid = id ?? uid
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const known = opts.find((o) => o.value === value)
  const text = known ? known.label : value ? unknownLabel(value) : ''
  const needle = q.trim()
  const shownOpts = needle ? opts.filter((o) => typeaheadPrefixMatch(o.label, needle) || o.label.toLowerCase().includes(needle.toLowerCase())) : opts
  const skip = (i: number) => !!shownOpts[i]?.disabled
  const close = () => { setOpen(false); setQ('') }
  const pick = (o: SelectOption) => { onChange(o.value); close() }
  const start = () => { const sel = shownOpts.findIndex((o) => o.value === value); setActive(sel >= 0 ? sel : Math.max(0, findItemIndex(shownOpts.length, 0, 1, false, skip))) }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { start(); setOpen(true); return }
      const n = findItemIndex(shownOpts.length, active + (e.key === 'ArrowDown' ? 1 : -1), e.key === 'ArrowDown' ? 1 : -1, false, skip)
      if (n >= 0) setActive(n)
    } else if (e.key === 'Enter') { if (open) { e.preventDefault(); const o = shownOpts[active]; if (o && !o.disabled) pick(o) } }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close() }
  }
  return (
    <div className={cx('ui-combo', className)}>
      <input
        ref={input} id={lid} role="combobox" className="ui-field ui-input" aria-label={label} aria-expanded={open} aria-controls={open ? `${lid}-list` : undefined} aria-autocomplete="list" aria-haspopup="listbox"
        aria-activedescendant={open && shownOpts.length ? `${lid}-list-o${active}` : undefined} aria-invalid={invalid || (!known && !!value) || undefined} disabled={disabled} autoComplete="off" spellCheck={false} data-setting={setting}
        value={open ? q : text} placeholder={open ? (known ? known.label : t('Search…')) : placeholder}
        onClick={() => { if (!open) { start(); setOpen(true) } }} onBlur={close}
        onChange={(e) => { setQ(open ? e.target.value : e.target.value.replace(text, '')); setActive(0); setOpen(true) }} onKeyDown={key} // typed next to the value it showed while closed: search for the new letters alone
      />
      <span className="ui-field-chev" aria-hidden="true"><Icon name="chevron" size={16} /></span>
      {open && (
        <Popover anchor={input} onClose={close} role="listbox" label={label} id={`${lid}-list`} sameWidth maxHeight={280} takeFocus={false} className="ui-menu ui-listbox">
          <Options id={`${lid}-list`} opts={shownOpts} active={active} value={value} onPick={pick} onHover={setActive} />
        </Popover>
      )}
    </div>
  )
}
