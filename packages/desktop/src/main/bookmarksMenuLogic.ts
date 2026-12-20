// The Bookmarks menu of the menu bar (Chrome's): Bookmark Manager, this tab, all tabs, the bar toggle, then the bar's bookmarks (folders as submenus) and Other Bookmarks. Pure: no electron imports.
import type { Bookmark } from '@boathouse/protocol'
import { menuTree, type MenuNode } from '../shared/bookmarks'
import type { MenuTpl } from './menuLogic'
import { msg } from '../shared/i18n'

export const BAR_ITEM = msg('Always Show Bookmarks Bar')
const nodes = (list: MenuNode[], send: (act: string) => void): MenuTpl[] => list.map((n): MenuTpl => n.children
  ? { label: n.label, i18n: false, submenu: n.children.length ? nodes(n.children, send) : [{ label: msg('(empty)'), enabled: false }] }
  : { label: n.label, i18n: false, click: () => send(`open:${n.url}`) })

/** The whole Bookmarks submenu. `send(act)` tells the renderer ('manager', 'star-front', 'all', 'bar', 'open:<url>'); accelerators are display only (the renderer owns the keys). */
export function bookmarksSubmenu(items: Bookmark[], bar: boolean, send: (act: string) => void): MenuTpl[] {
  const t = menuTree(items)
  const key = (accelerator: string) => ({ accelerator, registerAccelerator: false })
  return [
    { label: msg('Bookmark Manager'), ...key('CmdOrCtrl+Alt+B'), click: () => send('manager') },
    { type: 'separator' },
    { label: msg('Bookmark This Tab'), ...key('CmdOrCtrl+D'), click: () => send('star-front') },
    { label: msg('Bookmark All Tabs'), ...key('CmdOrCtrl+Shift+D'), click: () => send('all') },
    { label: BAR_ITEM, type: 'checkbox', checked: bar, ...key('CmdOrCtrl+Shift+B'), click: () => send('bar') },
    { type: 'separator' },
    ...nodes(t.bar, send),
    ...(t.bar.length ? [{ type: 'separator' } as MenuTpl] : []),
    { label: msg('Other Bookmarks'), submenu: t.other.length ? nodes(t.other, send) : [{ label: msg('(empty)'), enabled: false }] },
  ]
}

/** The menu tree with the Bookmarks submenu rebuilt and the View menu's "Always Show Bookmarks Bar" check set. */
export function withBookmarks(menu: MenuTpl[], items: Bookmark[], bar: boolean, send: (act: string) => void): MenuTpl[] {
  return menu.map((m) => m.label === 'Bookmarks' ? { ...m, submenu: bookmarksSubmenu(items, bar, send) }
    : (m.role?.toLowerCase() === 'viewmenu' || m.label === 'View') && m.submenu ? { ...m, submenu: m.submenu.map((i) => i.label === BAR_ITEM ? { ...i, checked: bar } : i) } : m)
}
