/** ⌘W / Ctrl+W, the close key. One place decides what it closes; the order is the same everywhere:
 *  1. a popover, menu or modal that is open (this includes Quick Look and an expanded viewer: both are dialogs)
 *  2. the focused split tile
 *  3. the focused workbench tab (a thread tab archives its thread, never deletes it; see components/tabKinds.tsx)
 *  Nothing else: the key never closes the window (the Electron menu gave up Cmd+W; the pop-out window closes itself). */

/** Anything that sits above the page and answers Esc. The voice call and dock panel are `dialog`s too but are not dismissed by it. */
export const LAYER = '[role="dialog"]:not(.call):not(.vover), [role="menu"], [role="listbox"]'

export type CloseTarget = 'layer' | 'tile' | 'tab'
/** What ⌘W acts on, given what is open. */
export const closeTarget = (s: { layer: boolean; tiled: boolean }): CloseTarget => (s.layer ? 'layer' : s.tiled ? 'tile' : 'tab')

/** ⌘W on the focused pane (after any layer): a Main chat is never archived or closed alone, so it only closes its pane when split and does nothing as the only pane; any other pane is a tile when split, else a tab. */
export const closePlan = (s: { main: boolean; tiled: boolean }): 'pane' | 'tab' | 'none' => (s.main ? (s.tiled ? 'pane' : 'none') : closeTarget({ layer: false, tiled: s.tiled }) === 'tile' ? 'pane' : 'tab')

export const isCloseKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean =>
  (mac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w'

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
