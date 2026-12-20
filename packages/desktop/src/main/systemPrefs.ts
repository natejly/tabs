import { app, BrowserWindow, nativeTheme, systemPreferences } from 'electron'
import { readSystemColors, systemAccentFrom, type SystemColorName } from '../shared/systemLook'

/** NM-003, NM-004: the system colours and accent, in the page's hands. Sent on `desktop:systemLook`; the page writes `--sys-*` and `--accent-sys`. */
export function systemLook() {
  const colors = process.platform === 'darwin' ? readSystemColors((n: SystemColorName) => systemPreferences.getColor(n as never)) : {}
  let def: string | undefined, rgba: string | undefined
  try { if (process.platform === 'darwin') def = (systemPreferences.getUserDefault('AppleAccentColor', 'string') as string | undefined) ?? '' } catch { /* unsupported */ }
  try { rgba = systemPreferences.getAccentColor() } catch { /* unsupported */ }
  if (process.platform === 'win32') def = '0' // Windows has its own accent: never the macOS multicolor blue
  return { colors, accent: systemAccentFrom(def, rgba), dark: nativeTheme.shouldUseDarkColors }
}

/** Pushes the look to a window now, on every change macOS reports (accent, appearance), and on focus (the backstop for a missed notification). */
export function watchSystemLook(win: BrowserWindow): void {
  const send = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:systemLook', systemLook()) }
  win.on('focus', send)
  win.webContents.on('did-finish-load', send)
  nativeTheme.on('updated', send)
  const subs: number[] = []
  try { if (process.platform === 'darwin') for (const n of ['AppleColorPreferencesChangedNotification', 'AppleAquaColorVariantChanged']) subs.push(systemPreferences.subscribeNotification(n, send)) } catch { /* unsupported */ }
  win.on('closed', () => {
    nativeTheme.off('updated', send)
    for (const s of subs) try { systemPreferences.unsubscribeNotification(s) } catch { /* ignore */ }
  })
}

/** One line in main/index.ts: every window the app opens watches the system look. */
export function installSystemLook(): void {
  app.on('browser-window-created', (_e, win) => watchSystemLook(win))
}
