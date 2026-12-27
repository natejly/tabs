/*
 * The legacy ui.tsx APIs (Modal, Segmented, Tip, ContextMenu, Combobox) as thin adapters over the primitives. ui.tsx re-exports these under the old names,
 * so existing callers are unchanged while everything renders the new Dialog, SegmentedControl, Tooltip, Menu and Combobox.
 */
import type { ReactElement, ReactNode } from 'react'
import type { IconName } from '../components/icons'
import { Dialog } from './Dialog'
import { ContextMenu, type MenuEntry } from './Menu'
import { SegmentedControl, type SegmentOption } from './SegmentedControl'
import { Combobox } from './Select'
import { Tooltip } from './Tooltip'
import { t } from '../../../shared/i18n'

/** One selectable menu row; `danger` renders it red, `checked` shows a check mark. */
export type MenuLeaf = { label: string; icon?: IconName; keepOpen?: boolean; danger?: boolean; checked?: boolean; disabled?: boolean; onSelect(): void }
/** `sub` makes it a group that opens beside its row (Move to, Color). */
export type MenuItem = 'sep' | MenuLeaf | { label: string; icon?: IconName; sub: MenuLeaf[] }

/** Legacy menu item shape as a new MenuEntry: sub-menu leaves become checkbox items, as before. */
export function menuFromLegacy(items: MenuItem[]): MenuEntry[] {
  return items.map((it) => it === 'sep' ? 'sep' : 'sub' in it ? { ...it, sub: it.sub.map((c) => ({ ...c, checked: !!c.checked })) } : it)
}
/** Legacy Modal sizes (sm 400, default 520, lg 720, xl 960) to Dialog sizes; xl has no equivalent and becomes lg. */
export const dialogSize = (s?: 'sm' | 'lg' | 'xl'): 'sm' | 'md' | 'lg' => (s === 'sm' ? 'sm' : s === 'lg' || s === 'xl' ? 'lg' : 'md')

/**
 * Legacy `Modal` API on the new Dialog.
 * @example
 * <ModalAdapter title="Rename" onClose={close}>…</ModalAdapter>
 */
export function ModalAdapter({ title, onClose, children, footer, size, label, dismissable }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'lg' | 'xl'; label?: string; dismissable?: boolean }) {
  return <Dialog title={title} onClose={onClose} footer={footer} size={dialogSize(size)} label={label} dismissable={dismissable}>{children}</Dialog>
}
/**
 * Legacy `Segmented` API on SegmentedControl.
 * @example
 * <SegmentedAdapter label="Theme" value={t} options={['light', 'dark']} onChange={setT} />
 */
export function SegmentedAdapter<T extends string>({ options, ...rest }: { value: T; options: { value: T; label: ReactNode }[] | readonly T[]; onChange: (v: T) => void; label: string; setting?: string }) {
  const opts: SegmentOption<T>[] = (options as unknown[]).map((o) => (typeof o === 'string' ? { value: o as T, label: o } : { value: (o as { value: T }).value, label: String((o as { label: ReactNode }).label), content: (o as { label: ReactNode }).label }))
  return <SegmentedControl {...rest} options={opts} />
}
/**
 * Legacy `Tip` API on Tooltip (the trigger's own ref is kept).
 * @example
 * <TipAdapter label="Close"><button aria-label="Close" /></TipAdapter>
 */
export function TipAdapter({ label, side, whenCut, children }: { label: ReactNode; side?: 'right' | 'bottom' | 'top'; /** The label repeats the trigger's own text: only when it is cut off. */ whenCut?: boolean; children: ReactElement }) {
  return <Tooltip label={label} side={side} whenCut={whenCut}>{children}</Tooltip>
}
/**
 * Legacy `ContextMenu` API on the new Menu.
 * @example
 * <ContextMenuAdapter x={pt.x} y={pt.y} onClose={() => setPt(null)} items={[{ label: 'Rename', onSelect: rename }]} />
 */
export function ContextMenuAdapter({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose(): void }) {
  return <ContextMenu x={x} y={y} items={menuFromLegacy(items)} onClose={onClose} />
}
/**
 * Legacy `Combobox` API (optional `label`, `id`) on the new Combobox.
 * @example
 * <ComboboxAdapter label="Model" value={model} options={models} onChange={setModel} />
 */
export function ComboboxAdapter({ id, value, options, onChange, label }: { id?: string; value: string; options: string[]; onChange(v: string): void; label?: string }) {
  return <Combobox id={id} value={value} options={options} onChange={onChange} label={label ?? t('Select')} />
}
