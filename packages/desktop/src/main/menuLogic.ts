/** The app menu's window-closing item gives up Cmd+W (the renderer owns it: it closes the open chat thread, never the window) and moves to Cmd+Shift+W. Pure: no electron imports. */
export const CLOSE_WINDOW_ACCEL = 'CmdOrCtrl+Shift+W'

export interface MenuTpl { role?: string; accelerator?: string; submenu?: MenuTpl[]; [k: string]: unknown }

/** True for an accelerator that is plain Cmd/Ctrl+W (no Shift or Alt). */
export const isPlainClose = (a: string | undefined): boolean => {
  if (!a) return false
  const parts = a.toLowerCase().split('+')
  return parts[parts.length - 1] === 'w' && !parts.includes('shift') && !parts.includes('alt') && !parts.includes('option')
}

/** Close Window (role close, or any item that explicitly holds plain Cmd+W) takes Cmd+Shift+W. Recurses into submenus; returns a new tree. */
export function moveCloseAccelerator<T extends MenuTpl>(items: T[]): T[] {
  return items.map((it) => ({
    ...it,
    ...(it.role === 'close' || isPlainClose(it.accelerator) ? { accelerator: CLOSE_WINDOW_ACCEL } : {}),
    ...(it.submenu ? { submenu: moveCloseAccelerator(it.submenu) } : {}),
  }))
}

/** Electron reports roles lowercased on live items ('viewmenu', not 'viewMenu'), so match case-insensitively. Appends make() items to that top-level menu's submenu; false if the menu is absent. */
export function appendToMenu<I>(items: { role?: string; submenu?: { append(i: I): void } | null }[], role: string, ...make: (() => I)[]): boolean {
  const sub = items.find((i) => i.role?.toLowerCase() === role.toLowerCase())?.submenu
  if (!sub) return false
  for (const m of make) sub.append(m())
  return true
}
