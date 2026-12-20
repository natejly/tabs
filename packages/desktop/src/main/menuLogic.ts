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

/** "Mod+Shift+B" as an Electron accelerator ("CmdOrCtrl+Shift+B"). */
export const toAccelerator = (chord: string): string => chord.replace(/\bMod\b/, 'CmdOrCtrl').replace(/\+Arrow(Up|Down|Left|Right)$/, '+$1').replace(/\+Enter$/, '+Return')

/** Menu items show the owner's rebound keys: `map` is default accelerator -> new accelerator (null = unbound, shown with none). Only items whose accelerator is a key in `map` change; returns a new tree. */
export function remapAccelerators<T extends MenuTpl>(items: T[], map: Record<string, string | null>): T[] {
  return items.map((it) => {
    const a = it.accelerator, to = a !== undefined && a in map ? map[a] : undefined
    return { ...it, ...(to !== undefined ? { accelerator: to ?? undefined } : {}), ...(it.submenu ? { submenu: remapAccelerators(it.submenu, map) } : {}) }
  })
}

/** Menu labels in the interface language. The base tree keeps English (it is the message key); a rebuild runs it through `tr`. An item marked `i18n: false` (a bookmark: the owner's own words) is left alone, and the mark is dropped. Returns a new tree. */
export function localizeMenu<T extends MenuTpl>(items: T[], tr: (s: string) => string): T[] {
  return items.map((it) => {
    const { i18n, ...rest } = it as MenuTpl & { i18n?: boolean }
    return { ...rest, ...(typeof it.label === 'string' && i18n !== false ? { label: tr(it.label) } : {}), ...(it.submenu ? { submenu: localizeMenu(it.submenu, tr) } : {}) } as unknown as T
  })
}
