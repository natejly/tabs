/*
 * Adapters from the legacy ui.tsx APIs (Modal, Segmented, Tip, ContextMenu items) to the new primitives, so PR B can flip an export without touching callers.
 * Not exported from ui.tsx yet: the legacy implementations still own the live `.modal`, `.seg`, `.tip` and `.ctx-menu` markup that specs and CSS depend on.
 */
import type { ReactElement, ReactNode } from 'react'
import { Dialog } from './Dialog'
import type { MenuEntry } from './Menu'
import { SegmentedControl, type SegmentOption } from './SegmentedControl'
import { Tooltip } from './Tooltip'

/** Legacy menu item shape (`ui.tsx` MenuItem) as a new MenuEntry: sub-menu leaves become checkbox items, as before. */
export function menuFromLegacy(items: ('sep' | { label: string; icon?: never; keepOpen?: boolean; danger?: boolean; checked?: boolean; onSelect(): void } | { label: string; sub: { label: string; keepOpen?: boolean; checked?: boolean; onSelect(): void }[] })[]): MenuEntry[] {
  return items.map((it) => it === 'sep' ? 'sep' : 'sub' in it ? { ...it, sub: it.sub.map((c) => ({ ...c, checked: !!c.checked })) } as MenuEntry : it as MenuEntry)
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
export function TipAdapter({ label, side, children }: { label: ReactNode; side?: 'right' | 'bottom' | 'top'; children: ReactElement }) {
  return <Tooltip label={label} side={side}>{children}</Tooltip>
}
