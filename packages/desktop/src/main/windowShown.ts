import type { BrowserWindow } from 'electron'

/** Tells a window's page whether it is on screen. The page cannot see that itself: background throttling is off (window.ts), and Chromium then calls a minimized or hidden window visible. macOS also sends `hide` for a window that is fully covered. */
export function watchWindowShown(win: BrowserWindow): void {
  const tell = (on: boolean): void => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:windowShown', on) }
  const yes = () => tell(true), no = () => tell(false)
  win.on('show', yes); win.on('restore', yes); win.on('focus', yes) // focus: the backstop for a missed one
  win.on('hide', no); win.on('minimize', no)
  win.webContents.on('did-finish-load', () => tell(win.isVisible() && !win.isMinimized()))
}
