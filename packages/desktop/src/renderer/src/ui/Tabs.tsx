/*
 * Tabs: the WAI-ARIA tabs pattern for a strip that swaps one panel (Bot editor sections, spreadsheet sheets, GenUi tabs).
 * Roving tab stop on the selected tab, arrows and Home/End move focus and select (automatic activation), disabled tabs are skipped.
 * Behaviour follows the same list-focus logic as the other primitives (ui/hooks.ts useRovingFocus, ported from Astryx's useListFocus; see THIRD_PARTY_NOTICES.md).
 */
import { useId, useRef, type ReactNode } from 'react'
import { useRovingFocus } from './hooks'
import { cx } from './util'

export type TabItem<T extends string> = { value: T; label: ReactNode; disabled?: boolean }

/**
 * Tab strip for switching one panel: role tablist with a tab per item. Tab lands on the selected tab; Left, Right, Home and End move and select. Give the panel `role="tabpanel"` and the `panelId`.
 * @example
 * <Tabs label="Sections" value={tab} tabs={[{ value: 'general', label: 'General' }, { value: 'memory', label: 'Memory' }]} onChange={setTab} panelId="editor-panel" />
 */
export function Tabs<T extends string>({ label, value, tabs, onChange, panelId, className }: {
  /** Accessible name of the strip. */
  label: string
  value: T
  tabs: TabItem<T>[]
  onChange: (v: T) => void
  /** Id of the tabpanel the tabs control (`aria-controls`). */
  panelId?: string
  className?: string
}) {
  const list = useRef<HTMLDivElement>(null)
  const base = useId()
  const onKeyDown = useRovingFocus(list, { selector: '[role="tab"]:not(:disabled)', orientation: 'horizontal', wrap: true, onMove: (el) => { const v = el.dataset.value as T | undefined; if (v !== undefined && v !== value) onChange(v) } })
  const stop = (tabs.find((t) => t.value === value && !t.disabled) ?? tabs.find((t) => !t.disabled))?.value
  return (
    <div ref={list} className={cx('ui-tabs', className)} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" id={`${base}-${t.value}`} data-value={t.value} aria-selected={t.value === value} aria-controls={panelId} disabled={t.disabled}
          tabIndex={t.value === stop ? 0 : -1} className="ui-tab" onClick={() => onChange(t.value)}>{t.label}</button>
      ))}
    </div>
  )
}
