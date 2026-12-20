import { type MenuItem, type MenuItemConstructorOptions } from 'electron'

/** A live menu item as a template, so the menu can be rebuilt (Cmd+W moved, accelerators remapped). Names say Tabs, not Boathouse. */
export const menuTpl = (it: MenuItem): MenuItemConstructorOptions => ({ role: it.role as MenuItemConstructorOptions['role'], type: it.type, label: it.label.replace(/Boathouse/g, 'Tabs'), accelerator: it.accelerator ?? undefined, registerAccelerator: it.registerAccelerator, enabled: it.enabled, visible: it.visible, checked: it.checked, click: it.role ? undefined : (it.click as MenuItemConstructorOptions['click']), submenu: it.submenu ? it.submenu.items.map(menuTpl) : undefined })
