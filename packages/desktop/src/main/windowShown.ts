import type { BrowserWindow } from 'electron'

/**
 * Tells a window's page whether the window is on screen. Our windows run with `backgroundThrottling: false` (window.ts), and then `document.hidden` stays false for one that is closed to the tray or minimised,
 * so a page that polls only while it is seen needs this (renderer lib/windowShown.ts). On macOS a fully covered window also counts as hidden: Electron sends `hide` and `show` for that.
 */
export function reportShown(win: BrowserWindow): void {
  const send = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:windowShown', win.isVisible() && !win.isMinimized()) }
  win.on('show', send); win.on('hide', send); win.on('minimize', send); win.on('restore', send)
  win.on('focus', send) // backstop for a missed `show`
  win.webContents.on('did-finish-load', send) // a page reloaded while hidden starts over
}
