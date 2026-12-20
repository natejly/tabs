import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { type NativeItem } from '../shared/nativeMenu'

/** Shows an app menu (the renderer's right-click menus) as a real OS menu; resolves the index path of the chosen item, null when dismissed. */
export function showNativeMenu(win: BrowserWindow | null, items: NativeItem[], pos?: { x: number; y: number }): Promise<number[] | null> {
  if (!win || win.isDestroyed() || !Array.isArray(items)) return Promise.resolve(null)
  return new Promise((resolve) => {
    const tpl = (list: NativeItem[], at: number[]): MenuItemConstructorOptions[] => list.map((it, i): MenuItemConstructorOptions => it.sep ? { type: 'separator' } : it.sub
      ? { label: String(it.label ?? ''), enabled: !it.disabled, submenu: tpl(it.sub, [...at, i]) }
      : { label: String(it.label ?? ''), enabled: !it.disabled, ...(it.checked !== undefined ? { type: 'checkbox' as const, checked: it.checked } : {}), click: () => resolve([...at, i]) })
    // The close callback can fire before the click; wait a beat so a chosen item wins.
    Menu.buildFromTemplate(tpl(items, [])).popup({ window: win, ...(pos ? { x: Math.round(pos.x), y: Math.round(pos.y) } : {}), callback: () => setTimeout(() => resolve(null), 80) })
  })
}
