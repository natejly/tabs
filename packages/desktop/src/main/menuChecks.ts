import { Menu, type MenuItem } from 'electron'
import { state } from './state'

const find = (items: MenuItem[], label: string): MenuItem | undefined => { for (const i of items) { if (i.label === label) return i; const f = i.submenu ? find(i.submenu.items, label) : undefined; if (f) return f } return undefined }
/** The View and app-menu checkboxes follow the settings (the owner may change them in Settings); called after each settings poll. Looks the items up live, since the menu is rebuilt when bookmarks change. */
export function syncMenuChecks(): void {
  const items = Menu.getApplicationMenu()?.items
  if (!items) return
  const full = find(items, 'Always Show Full URLs'), warn = find(items, 'Warn Before Quitting')
  if (full) full.checked = state.showFullUrls
  if (warn) warn.checked = state.warnBeforeQuit
}
