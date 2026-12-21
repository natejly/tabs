import { app, BrowserWindow, nativeTheme, systemPreferences } from 'electron'
import { hour12From, readSystemColors, systemAccentFrom, type SystemColorName } from '../shared/systemLook'

/** NM-003, NM-004: the system colours and accent, in the page's hands. Sent on `desktop:systemLook`; the page writes `--sys-*` and `--accent-sys`. */
export function systemLook() {
  const colors = process.platform === 'darwin' ? readSystemColors((n: SystemColorName) => systemPreferences.getColor(n as never)) : {}
  let def: string | undefined, rgba: string | undefined
  try { if (process.platform === 'darwin') def = (systemPreferences.getUserDefault('AppleAccentColor', 'string') as string | undefined) ?? '' } catch { /* unsupported */ }
  try { rgba = systemPreferences.getAccentColor() } catch { /* unsupported */ }
  if (process.platform === 'win32') def = '0' // Windows has its own accent: never the macOS multicolor blue
  let hour12: boolean | undefined
  try { if (process.platform === 'darwin') hour12 = hour12From(systemPreferences.getUserDefault('AppleICUForce24HourTime', 'boolean'), systemPreferences.getUserDefault('AppleICUForce12HourTime', 'boolean')) } catch { /* unsupported */ }
  return { colors, accent: systemAccentFrom(def, rgba), dark: nativeTheme.shouldUseDarkColors, hour12, locale: preferredLocale() }
}

/** NM-059: the first of the user's preferred languages ("en-GB", "en-DE": language and region), which carries the region's date format. */
function preferredLocale(): string | undefined {
  try { return process.platform === 'darwin' ? app.getPreferredSystemLanguages()[0] : undefined } catch { return undefined }
}

/** Pushes the look to a window now, on every change macOS reports (accent, appearance), and on focus (the backstop for a missed notification). */
export function watchSystemLook(win: BrowserWindow): void {
  const send = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:systemLook', systemLook()) }
  const key = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:windowKey', win.isFocused()) } // NM-005: a focused <webview> guest still leaves the window key
  win.on('focus', send); win.on('focus', key); win.on('blur', key)
  win.webContents.on('did-finish-load', send); win.webContents.on('did-finish-load', key)
  nativeTheme.on('updated', send)
  const subs: number[] = []
  try { if (process.platform === 'darwin') for (const n of ['AppleColorPreferencesChangedNotification', 'AppleAquaColorVariantChanged', 'AppleLocalePreferencesChangedNotification', 'AppleDatePreferencesChangedNotification']) subs.push(systemPreferences.subscribeNotification(n, send)) } catch { /* unsupported */ }
  win.on('closed', () => {
    nativeTheme.off('updated', send)
    for (const s of subs) try { systemPreferences.unsubscribeNotification(s) } catch { /* ignore */ }
  })
}

/** One line in main/index.ts: every window the app opens watches the system look. */
export function installSystemLook(): void {
  app.on('browser-window-created', (_e, win) => watchSystemLook(win))
}
