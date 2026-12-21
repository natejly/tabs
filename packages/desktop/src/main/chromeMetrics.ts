import { release } from 'node:os'
import type { BrowserWindow } from 'electron'
import { trafficMetrics } from './frame'

/** NM-020: tells the page where the traffic lights really are (--traffic-x, --traffic-cy, --traffic-w; renderer/lib/appearance.ts applies them), so the toolbar and the sidebar's first row line up with the lights the OS drew. Mac only. */
export function publishChromeMetrics(win: BrowserWindow): void {
  if (process.platform !== 'darwin' || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send('desktop:chromeMetrics', trafficMetrics(release(), win.getWindowButtonPosition()))
}
