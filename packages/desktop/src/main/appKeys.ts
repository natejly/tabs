import { app, ipcMain, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { APP_CHORDS, setActiveChords } from '../shared/appChords'
import { localizeMenu, remapAccelerators, toAccelerator, type MenuTpl } from './menuLogic'
import { t } from '../shared/i18n'
import { menuTpl } from './menuTpl'
import { forwardsKey } from './webGuard'

let baseMenu: MenuTpl[] | null = null
let lastMap: Record<string, string | null> = {}
/** Builds the menu bar from the English base tree: the owner's rebound keys, then the interface language. */
function setMenu(map: Record<string, string | null>): void {
  if (baseMenu) Menu.setApplicationMenu(Menu.buildFromTemplate(localizeMenu(remapAccelerators(baseMenu, map), t) as MenuItemConstructorOptions[]))
}

/** Takes the finished (English) menu tree as the base and shows it. */
export function installMenu(tree: MenuTpl[]): void { baseMenu = tree; setMenu(lastMap) }

/** The interface language changed: rebuild the menu bar in it. */
export function relocalizeMenu(): void { setMenu(lastMap) }

/** The renderer's effective chords (id -> chord, shared/keybindings.ts effective()): what a page forwards, and the keys the menu shows. */
function applyChords(eff: Record<string, string>): void {
  setActiveChords(Object.values(eff))
  const map: Record<string, string | null> = {}
  for (const [id, def] of Object.entries(APP_CHORDS)) {
    const to = id in eff ? toAccelerator(eff[id]!) : null
    if (to !== toAccelerator(def)) map[toAccelerator(def)] = to
  }
  lastMap = map
  const live = Menu.getApplicationMenu()
  if (!live || (!baseMenu && !Object.keys(map).length)) return
  baseMenu ??= live.items.map(menuTpl) as MenuTpl[]
  setMenu(map)
}

/** Changes the menu tree (a dynamic submenu) and rebuilds the menu with the owner's rebound keys applied, so a later rebind does not bring the old tree back. */
export function patchMenu(fn: (menu: MenuTpl[]) => MenuTpl[]): void {
  const live = Menu.getApplicationMenu()
  if (!live) return
  baseMenu = fn(baseMenu ?? (live.items.map(menuTpl) as MenuTpl[]))
  setMenu(lastMap)
}

/**
 * Keys typed inside an <iframe> of an app window (canvas, html preview, file viewer) never reach the app's keydown listeners, and every such frame is sandboxed, so nothing in the
 * page can listen from inside. The renderer tells main when focus is in a frame (`desktop:frameFocus`); until it leaves, the app's own shortcuts (shared/appChords.ts) are taken
 * here and sent back as `web:key`, which the renderer replays (lib/forwardedKeys.ts). Same list and same replay as web pages (main/web.ts).
 */
export function installAppKeys(): void {
  ipcMain.on('desktop:chords', (_e, eff: unknown) => {
    if (!eff || typeof eff !== 'object' || Object.keys(eff).length > 300) return
    const ok = Object.entries(eff).every(([id, k]) => /^[a-z][a-z0-9:]{0,40}$/.test(id) && typeof k === 'string' && /^[A-Za-z0-9+\[\]\\,.\/;'`=-]{1,40}$/.test(k))
    if (ok) applyChords(eff as Record<string, string>)
  })
  const inFrame = new WeakSet<WebContents>()
  ipcMain.on('desktop:frameFocus', (e, on) => { if (on === true) inFrame.add(e.sender); else inFrame.delete(e.sender) })
  app.on('web-contents-created', (_e, wc) => {
    if (wc.getType() !== 'window') return // the main window and pop-outs; a webview guest is main/web.ts
    wc.on('before-input-event', (e, input) => {
      if (!inFrame.has(wc) || !forwardsKey(input, process.platform === 'darwin')) return
      if (wc.getURL().includes('#/pop/') && input.key.toLowerCase() !== 'w') return // a pop-out binds only ⌘W (components/PopOut.tsx)
      e.preventDefault()
      wc.send('web:key', { key: input.key, code: input.code, shift: input.shift, meta: input.meta, control: input.control, alt: input.alt })
    })
  })
}
