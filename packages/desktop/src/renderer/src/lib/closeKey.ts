import { modOnly } from './keynav'
/** ⌘W / Ctrl+W, the close key. One place decides what it closes; the order is the same everywhere:
 *  1. a popover, menu or modal that is open (this includes Quick Look and an expanded viewer: both are dialogs)
 *  2. the current Stage item (then the Stage hides when none are left; components/Stage.tsx)
 *  3. with nothing of those, the window (it hides to the tray, or a pop-out closes), the way ⌘W works in every Mac app (NM-017; shared/closeAction.ts decides between 2 and 3). */

/** Anything that sits above the page and answers Esc. The dock panel is a dialog too but is not dismissed by it.
 *  A listbox counts only as a popover (ui/Popover.tsx marks it data-ui-layer): one that is page content (the New tab's choices, a Library file list) is always on screen and would swallow ⌘W as an Esc aimed at the composer. */
export const LAYER = '[role="dialog"], [role="menu"], [role="listbox"][data-ui-layer]'


export const isCloseKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean =>
  modOnly(e, mac) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w'

/** The topmost open layer (the last one in the document), or null. */
export const topLayer = (root: ParentNode = document): HTMLElement | null => {
  const all = root.querySelectorAll<HTMLElement>(LAYER)
  return all[all.length - 1] ?? null
}

/** Close the topmost layer the way Esc would: every layer already owns its Esc (focus return, stacked modals, unsaved guards). Returns false when none is open. */
export function dismissLayer(): boolean {
  const layer = topLayer()
  if (!layer) return false
  const a = document.activeElement as HTMLElement | null
  // Focus inside the layer: aim at the layer itself (a viewer's Esc ignores keys typed in its editor). Focus outside (a combobox input): aim there.
  const target = a && a !== document.body && !layer.contains(a) ? a : layer
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  return true
}
