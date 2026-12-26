/*
 * MIT-licensed parts (THIRD_PARTY_NOTICES.md); sources:
 *   packages/core/src/DropdownMenu/DropdownMenu.tsx, DropdownMenuItem.tsx, DropdownMenuSubMenu.tsx, menuItemRoles.ts   roles (menu, menuitem, menuitemcheckbox), roving focus, Home/End, typeahead over item labels, submenu opens on Right and closes on Left or Escape
 *   packages/core/src/ContextMenu/ContextMenu.tsx   the same list opened at a point
 *   packages/core/src/hooks/useListFocus.ts, useTypeahead.ts   see focus.ts and typeahead.ts
 * Changes: React 18, no touch bottom sheet or drill-in, submenus are nested Popovers (so Escape closes only the top layer), item model is a plain array, skin is ui/primitives.css.
 * See THIRD_PARTY_NOTICES.md.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type KeyboardEvent, type PointerEvent } from 'react'
import { Icon, type IconName } from '../components/icons'
import { isKeyLetter } from '../lib/keynav'
import { useRovingFocus } from './hooks'
import { Popover } from './Popover'
import { useTypeahead } from './typeahead'
import { cx } from './util'
import { entryAt, toNative } from '../../../shared/nativeMenu'
import type { Align, Side } from './position'

/** One selectable menu row. `checked` makes it a checkbox item with a check mark; `danger` tints it red; `keepOpen` leaves the menu open after selecting. */
export type MenuLeaf = { label: string; icon?: IconName; shortcut?: string; /** One letter that picks this row while the menu has the keyboard (shown as its shortcut). */ letter?: string; danger?: boolean; desc?: string; checked?: boolean; disabled?: boolean; keepOpen?: boolean; onSelect(): void }
/** A row that opens a submenu to its right. */
export type MenuGroup = { label: string; icon?: IconName; disabled?: boolean; sub: MenuEntry[] }
/** Non-interactive content (a usage meter, a note) between rows. */
export type MenuNode = { label: string; node: ReactNode }
/** A menu entry: `'sep'` is a separator line. */
export type MenuEntry = 'sep' | MenuLeaf | MenuGroup | MenuNode

const ITEM = '[role^="menuitem"]:not(:disabled)'
const hitsKeyboard = () => document.documentElement.dataset.input === 'key'

function MenuItems({ items, onClose, onLeft }: { items: MenuEntry[]; onClose: () => void; onLeft?: () => void }) {
  const list = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<{ label: string; el: HTMLElement } | null>(null)
  const rove = useRovingFocus(list, { selector: ITEM, orientation: 'vertical', wrap: true })
  const els = () => Array.from(list.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])
  const ta = useTypeahead({ labels: () => els().map((e) => e.textContent), current: () => els().indexOf(document.activeElement as HTMLElement), onMatch: (i) => els()[i]?.focus() })
  const openSub = useCallback((label: string, el: HTMLElement) => setSub({ label, el }), [])
  // The pointer opens a submenu and leaves it again. Both wait a moment: a quick pass over a row opens nothing, and a diagonal move into the open submenu does not close it.
  const timer = useRef(0)
  const later = (ms: number, f: () => void) => { clearTimeout(timer.current); timer.current = window.setTimeout(f, ms) }
  useEffect(() => () => clearTimeout(timer.current), [])
  const hover = (e: PointerEvent<HTMLElement>, group?: string) => {
    if (e.pointerType === 'touch') return
    clearTimeout(timer.current)
    if (group && sub?.label === group) return // back from a neighbour, or into the submenu itself
    const row = e.currentTarget.closest<HTMLElement>(ITEM) ?? e.currentTarget.querySelector<HTMLElement>(ITEM)
    if (!row || (row as HTMLButtonElement).disabled) return
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) row.focus({ preventScroll: true })
    if (group) later(120, () => openSub(group, row))
    else if (sub) later(200, () => setSub(null))
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' && (e.target as HTMLElement).getAttribute('aria-haspopup') === 'menu') { e.preventDefault(); e.stopPropagation(); openSub((e.target as HTMLElement).dataset.label ?? '', e.target as HTMLElement); return }
    if (e.key === 'ArrowLeft' && onLeft) { e.preventDefault(); e.stopPropagation(); onLeft(); return }
    if (e.key === 'Tab') { onClose(); return }
    if (e.key.length === 1 && ta.onKeyDown(e.nativeEvent)) { e.preventDefault(); e.stopPropagation(); return }
    rove(e)
  }
  const slot = items.some((it) => it !== 'sep' && !('node' in it) && it.icon) // one row with an icon: the others keep its place, so every label starts at the same edge
  const icon = (name?: IconName) => (name ? <Icon name={name} size={16} /> : slot && <span className="ui-menu-noicon" aria-hidden="true" />)
  return (
    <div ref={list} className="ui-menu-list" onKeyDown={key}>
      {items.map((it, i) => it === 'sep' ? <div key={`s${i}`} className="ui-menu-sep" role="separator" /> : 'node' in it ? <div key={`n${i}`} role="group" aria-label={it.label}>{it.node}</div> : 'sub' in it ? (
        <div key={it.label} onPointerEnter={(e) => hover(e, it.label)} onPointerLeave={() => { if (sub?.label !== it.label) clearTimeout(timer.current) }}>
          <button type="button" role="menuitem" className="ui-menu-item" aria-haspopup="menu" aria-expanded={sub?.label === it.label} disabled={it.disabled} data-label={it.label} tabIndex={-1}
            onClick={(e) => openSub(it.label, e.currentTarget)}>
            {icon(it.icon)}<span className="ui-menu-label">{it.label}</span><span className="ui-menu-chev" aria-hidden="true"><Icon name="chevron" size={12} /></span>
          </button>
          {sub?.label === it.label && (
            <Menu anchor={{ current: sub.el } as RefObject<HTMLElement>} side="right" offset={0} label={it.label} items={it.sub} onClose={onClose} onLeft={() => setSub(null)} onDismiss={() => setSub(null)} />
          )}
        </div>
      ) : (
        <button key={`${i}:${it.label}`} type="button" role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.checked === undefined ? undefined : it.checked} disabled={it.disabled} tabIndex={-1}
          className={cx('ui-menu-item', it.danger && 'danger', it.desc && 'has-desc')} onPointerEnter={hover} onClick={() => { it.onSelect(); if (!it.keepOpen) onClose() }}>
          {icon(it.icon)}
          {it.desc ? <span className="ui-menu-label"><span className="ui-menu-title">{it.label}</span><span className="ui-menu-desc">{it.desc}</span></span> : <span className="ui-menu-label">{it.label}</span>}
          {(it.shortcut ?? it.letter) && <kbd className="ui-kbd">{it.shortcut ?? it.letter!.toUpperCase()}</kbd>}
          {it.checked && <Icon name="check" size={14} />}
        </button>
      ))}
    </div>
  )
}

export type MenuProps = {
  items: MenuEntry[]
  onClose: () => void
  /** Element to open against, or a point. */
  anchor: RefObject<HTMLElement | null> | { x: number; y: number }
  side?: Side
  align?: Align
  /** Accessible name. */
  label?: string
  offset?: number
  /** Submenus: ArrowLeft closes this level. */
  onLeft?: () => void
  /** Closes only this level (a submenu on Escape or outside press); `onClose` closes the whole menu. Defaults to `onClose`. */
  onDismiss?: () => void
}
/**
 * Menu panel: mount to open. Up and Down move (wrapping), Home and End jump, typing a letter jumps to the next label that starts with it, Right opens a submenu and Left or Escape closes it,
 * Enter or Space selects, Escape or an outside press closes, Tab closes, and focus returns to what had it. Opened by keyboard it focuses the first item; opened by pointer it focuses the panel.
 * @example
 * {open && <Menu anchor={btn} onClose={() => setOpen(false)} items={[{ label: 'Rename', icon: 'edit', shortcut: '⌘R', onSelect: rename }, 'sep', { label: 'Delete', danger: true, onSelect: del }]} />}
 */
export function Menu({ items, onClose, anchor, side = 'bottom', align = 'start', label, offset, onLeft, onDismiss }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (hitsKeyboard()) ref.current?.querySelector<HTMLElement>(ITEM)?.focus() }, [])
  const rows = useRef({ items, onClose })
  rows.current = { items, onClose }
  useEffect(() => { // row letters: on the window, as a menu opened by pointer holds focus on the panel, outside the list
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || !ref.current?.contains(e.target as Node)) return
      const hit = rows.current.items.find((i): i is MenuLeaf => typeof i === 'object' && 'onSelect' in i && !!i.letter && isKeyLetter(e, i.letter))
      if (!hit) return
      e.preventDefault(); e.stopPropagation()
      if (hit.disabled) return
      hit.onSelect()
      if (!hit.keepOpen) rows.current.onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <Popover ref={ref} anchor={anchor} onClose={onDismiss ?? onClose} side={side} align={align} offset={offset} role="menu" label={label} trapFocus={false} focus="panel" className="ui-menu">
      <MenuItems items={items} onClose={onClose} onLeft={onLeft} />
    </Popover>
  )
}

/**
 * Right-click menu at a point: the same Menu opened at (x, y), kept inside the window.
 * @example
 * {pt && <ContextMenu x={pt.x} y={pt.y} onClose={() => setPt(null)} items={items} />}
 */
export function ContextMenu({ x, y, items, onClose, label }: { x: number; y: number; items: MenuEntry[]; onClose: () => void; label?: string }) {
  // In the desktop app a right-click menu is a real OS menu (an entry that draws its own content keeps it in the page).
  const native = typeof window !== 'undefined' && window.desktop?.environment?.nativeMenus && window.desktop.showMenu ? toNative(items) : null
  const hold = useRef({ items, onClose })
  hold.current = { items, onClose }
  useEffect(() => {
    if (!native) return
    let dead = false
    void window.desktop.showMenu!(native, { x, y }).then((path) => { if (dead) return; hold.current.onClose(); const e = path ? entryAt<{ onSelect?: () => void }>(hold.current.items, path) : undefined; e?.onSelect?.() }).catch(() => hold.current.onClose())
    return () => { dead = true }
  }, [x, y]) // eslint-disable-line react-hooks/exhaustive-deps -- one popup per open
  if (native) return null
  return <Menu anchor={{ x, y }} items={items} onClose={onClose} label={label} side="bottom" align="start" />
}

/**
 * A button that opens a Menu under it. Sets `aria-haspopup` and `aria-expanded`; ArrowDown on the button opens it with the first item focused.
 * @example
 * <MenuTrigger label="More" items={items}><Button variant="ghost" icon="plus" aria-label="More" /></MenuTrigger>
 */
export function MenuTrigger({ items, label, side, align, onOpen, children }: { items: MenuEntry[]; label: string; side?: Side; align?: Align; /** Called each time the menu opens (to load the rows it shows). */ onOpen?: () => void; children: (p: { ref: RefObject<HTMLButtonElement>; 'aria-haspopup': 'menu'; 'aria-expanded': boolean; 'aria-controls'?: string; onClick: () => void; onKeyDown: (e: KeyboardEvent) => void }) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const id = useId()
  const show = (v: boolean): void => { if (v && !open) onOpen?.(); setOpen(v) }
  return (
    <>
      {children({ ref, 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? id : undefined, onClick: () => show(!open), onKeyDown: (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); show(true) } } })}
      {open && <Menu anchor={ref} items={items} label={label} side={side} align={align} onClose={() => setOpen(false)} />}
    </>
  )
}
