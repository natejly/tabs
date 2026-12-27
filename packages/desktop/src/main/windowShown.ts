import type { BrowserWindow } from 'electron'

/**
 * Tells a window's page whether the window is on screen. Our windows run with `backgroundThrottling: false` (window.ts), and then `document.hidden` stays false for one that is closed to the tray or minimised,
 * so a page that polls only while it is seen needs this (renderer lib/windowShown.ts). On macOS a fully covered window also counts as hidden: Electron sends `hide` and `show` for that, but `isVisible()` stays true, so the event is what counts.
 */
export function reportShown(win: BrowserWindow): void {
  let hidden = false
  const send = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:windowShown', !hidden && win.isVisible() && !win.isMinimized()) }
  const back = () => { hidden = false; send() }
  win.on('hide', () => { hidden = true; send() })
  win.on('show', back); win.on('restore', back); win.on('minimize', send)
  win.on('focus', back) // backstop for a missed `show`
  win.webContents.on('did-finish-load', send) // a page reloaded while hidden starts over
}
