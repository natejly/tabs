/*
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/SegmentedControl/SegmentedControl.tsx, SegmentedControlItem.tsx   radiogroup + radio roles, one roving tab stop on the selected segment,
 *   arrows/Home/End move focus and selection follows focus (APG radio group), disabled segments are skipped
 * Changes: React 18, no touch tracking or selection-slide motion, an icon mode (labels become icons with tooltips) that can switch on by itself when the labels do not fit,
 * skin is ui/primitives.css. Keyboard wraps at the ends as in Astryx and the APG radio group; the layout never wraps. See THIRD_PARTY_NOTICES.md.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../components/icons'
import { useRovingFocus } from './hooks'
import { Tooltip } from './Tooltip'
import { cx } from './util'

export type SegmentOption<T extends string> = { value: T; label: string; icon?: IconName; /** Tooltip in icon mode (defaults to the label); on a disabled segment, the reason, in every mode. */ tip?: string; disabled?: boolean; /** Replaces the label text in text mode (a badge, a count). */ content?: ReactNode }

/**
 * Pick-one control for 2 to 5 short options, 32px tall with 24px segments. A radio group: Tab lands on the selected segment, arrows move and select, Home and End jump. Never wraps its labels:
 * set `icons` (or `icons="auto"`, which switches when the labels do not fit) to show icons with tooltips instead.
 * @example
 * <SegmentedControl label="Theme" value={theme} options={['light', 'dark']} onChange={setTheme} />
 */
export function SegmentedControl<T extends string>({ value, options, onChange, label, icons = false, disabled, setting, className }: {
  value: T
  options: SegmentOption<T>[] | readonly T[]
  onChange: (v: T) => void
  /** Accessible name of the group. */
  label: string
  /** `true` icon-only, `'auto'` icons only when the text labels overflow the width they have. Needs `icon` on every option. */
  icons?: boolean | 'auto'
  disabled?: boolean
  /** Registry id of this row (see pages/settingRow.tsx). */
  setting?: string
  className?: string
}) {
  const opts: SegmentOption<T>[] = (options as unknown[]).map((o) => (typeof o === 'string' ? { value: o as T, label: o } : (o as SegmentOption<T>)))
  const group = useRef<HTMLDivElement>(null)
  const fullWidth = useRef(0)
  const [auto, setAuto] = useState(false)
  const canIcons = opts.every((o) => o.icon)
  useLayoutEffect(() => {
    if (icons !== 'auto' || !canIcons) { setAuto(false); return }
    const el = group.current
    const host = el?.parentElement
    if (!el || !host) return
    const measure = () => {
      if (!auto) fullWidth.current = el.scrollWidth // text mode is on screen: remember how wide it needs to be
      setAuto(fullWidth.current > host.clientWidth)
    }
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(host)
    return () => ro?.disconnect()
  }, [icons, canIcons, auto, opts.length])
  const asIcons = canIcons && (icons === true || (icons === 'auto' && auto))
  const enabled = opts.filter((o) => !o.disabled && !disabled)
  const stop = (opts.find((o) => o.value === value && !o.disabled && !disabled) ?? enabled[0])?.value // the one Tab stop
  const onKeyDown = useRovingFocus(group, { selector: '[role="radio"]:not([aria-disabled="true"])', orientation: 'horizontal', wrap: true, onMove: (el) => { if (!disabled && el.dataset.value !== undefined && el.dataset.value !== value) onChange(el.dataset.value as T) } })
  return (
    <div ref={group} className={cx('ui-seg', asIcons && 'icons', className)} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} data-setting={setting} onKeyDown={onKeyDown}>
      {opts.map((o) => {
        const off = !!o.disabled || !!disabled
        const btn = (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} aria-disabled={off || undefined} aria-label={asIcons ? o.label : undefined}
            data-value={o.value} tabIndex={o.value === stop ? 0 : -1} className="ui-seg-item" onClick={() => { if (!off && o.value !== value) onChange(o.value) }}>
            {asIcons ? <Icon name={o.icon!} size={16} /> : <>{o.icon && <Icon name={o.icon} size={14} />}{o.content ?? o.label}</>}
          </button>
        )
        return asIcons ? <Tooltip key={o.value} label={o.tip ?? o.label}>{btn}</Tooltip> : off && o.tip ? <Tooltip key={o.value} label={o.tip}>{btn}</Tooltip> : btn // a disabled segment says why in every mode
      })}
    </div>
  )
}
