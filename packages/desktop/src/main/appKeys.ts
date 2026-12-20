import { app, ipcMain, Menu, type BrowserWindow, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { APP_CHORDS, chordToKey, setActiveChords } from '../shared/appChords'
import { applyPatches, MENU_STATE0, menuPatches, parseMenuState, type MenuState } from './appMenu'
import { localizeMenu, remapAccelerators, toAccelerator, type MenuTpl } from './menuLogic'
import { t } from '../shared/i18n'
import { forwardsKey } from './webGuard'

let baseMenu: MenuTpl[] | null = null
let lastMap: Record<string, string | null> = {}
let lastEff: Record<string, string> = {}
let menuState: MenuState = MENU_STATE0
let packaged = true
let labelKey = ''
const patchesNow = () => menuPatches(menuState, packaged)
/** Builds the menu bar from the English base tree: the window state's labels, the owner's rebound keys, then the interface language. */
function setMenu(map: Record<string, string | null>): void {
  if (!baseMenu) return
  const p = patchesNow()
  labelKey = JSON.stringify(p.labels)
  Menu.setApplicationMenu(Menu.buildFromTemplate(localizeMenu(remapAccelerators(applyPatches(baseMenu, [...p.labels, ...p.flags]), map), t) as MenuItemConstructorOptions[]))
}
/** Enabled, checked and visible follow the live menu (Electron's delegate reads them on open); labels do not, so a label change rebuilds. */
function flagsInPlace(): void {
  const m = Menu.getApplicationMenu()
  if (!m) return
  for (const f of patchesNow().flags) { const it = m.getMenuItemById(f.id); if (!it) continue; if (f.enabled !== undefined) it.enabled = f.enabled; if (f.checked !== undefined) it.checked = f.checked; if (f.visible !== undefined) it.visible = f.visible }
}
/** The window changed state (renderer: desktop:menuState; main: full screen). */
export function setMenuState(p: Partial<MenuState>, isPackaged = packaged): void {
  menuState = { ...menuState, ...p }; packaged = isPackaged
  if (JSON.stringify(patchesNow().labels) !== labelKey) setMenu(lastMap)
  else flagsInPlace()
}
export const getMenuState = (): MenuState => menuState
/** Replays a chord into the window as a key press (the renderer's key handlers run it). `id`: the command's effective key; unbound commands do nothing. */
export function replayChord(win: BrowserWindow | null, chord: string | undefined): void {
  if (!chord || !win || win.isDestroyed()) return
  const k = chordToKey(chord, process.platform === 'darwin')
  win.webContents.send('web:key', { key: k.key, code: k.code, shift: k.shift, meta: k.meta, control: k.control, alt: k.alt })
}
export const effectiveChord = (id: string): string | undefined => (Object.keys(lastEff).length ? lastEff[id] : APP_CHORDS[id])

/** Takes the finished (English) menu tree as the base and shows it. */
export function installMenu(tree: MenuTpl[], isPackaged = true): void { baseMenu = tree; packaged = isPackaged; setMenu(lastMap) }

/** The interface language changed: rebuild the menu bar in it. */
export function relocalizeMenu(): void { setMenu(lastMap) }

/** The renderer's effective chords (id -> chord, shared/keybindings.ts effective()): what a page forwards, and the keys the menu shows. */
function applyChords(eff: Record<string, string>): void {
  lastEff = eff
  setActiveChords(Object.values(eff))
  const map: Record<string, string | null> = {}
  for (const [id, def] of Object.entries(APP_CHORDS)) {
    const to = id in eff ? toAccelerator(eff[id]!) : null
    if (to !== toAccelerator(def)) map[toAccelerator(def)] = to
  }
  lastMap = map
  setMenu(map)
}

/** Changes the menu tree (a dynamic submenu) and rebuilds the menu with the owner's rebound keys applied, so a later rebind does not bring the old tree back. */
export function patchMenu(fn: (menu: MenuTpl[]) => MenuTpl[]): void {
  if (!baseMenu) return
  baseMenu = fn(baseMenu)
  setMenu(lastMap)
}

/**
 * Keys typed inside an <iframe> of an app window (canvas, html preview, file viewer) never reach the app's keydown listeners, and every such frame is sandboxed, so nothing in the
 * page can listen from inside. The renderer tells main when focus is in a frame (`desktop:frameFocus`); until it leaves, the app's own shortcuts (shared/appChords.ts) are taken
 * here and sent back as `web:key`, which the renderer replays (lib/forwardedKeys.ts). Same list and same replay as web pages (main/web.ts).
 */
export function installAppKeys(mainWindow: () => BrowserWindow | null = () => null): void {
  ipcMain.on('desktop:menuState', (e, x: unknown) => { if (e.sender === mainWindow()?.webContents) setMenuState(parseMenuState(x)) })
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
