import { BrowserWindow, systemPreferences } from 'electron'
import { glassAccent } from '../shared/glassAccent'

/** The system accent as #rrggbb, or null (graphite, multicolour, Linux, unavailable). */
export function systemAccent(): string | null {
  try {
    if (process.platform === 'darwin') {
      const d = systemPreferences.getUserDefault('AppleAccentColor', 'string') as string | undefined
      if (d === undefined || d === '-1') return null // multicolour / graphite
    } else if (process.platform !== 'win32') return null
    return '#' + systemPreferences.getAccentColor().slice(0, 6)
  } catch { return null }
}

export const currentGlassAccent = () => glassAccent(systemAccent())

/** Pushes the accent to a window now and whenever the system changes it (focus is the backstop for the macOS notification). */
export function watchGlassAccent(win: BrowserWindow): void {
  const send = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:glassAccent', currentGlassAccent()) }
  win.on('focus', send)
  win.webContents.on('did-finish-load', send)
  let sub: number | undefined
  try { if (process.platform === 'darwin') sub = systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', send) } catch { /* unsupported */ }
  if (process.platform === 'win32') systemPreferences.on('accent-color-changed', send)
  win.on('closed', () => {
    try { if (sub !== undefined) systemPreferences.unsubscribeNotification(sub) } catch { /* ignore */ }
    if (process.platform === 'win32') systemPreferences.off('accent-color-changed', send)
  })
}
