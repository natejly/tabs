import { app } from 'electron'
import { autoUpdater } from 'electron-updater'

/**
 * Auto-update from the private GitHub releases of natejly/boathouse (publish config in electron-builder.config.mjs).
 * Off unless the packaged app has BOATHOUSE_GH_TOKEN (a read-only token) in its environment. Nothing is ever published from here.
 */
export function startUpdater(): void {
  const token = process.env.BOATHOUSE_GH_TOKEN
  if (!app.isPackaged || !token) return
  autoUpdater.requestHeaders = { Authorization: `token ${token}` }
  autoUpdater.on('error', (e) => console.error('[desktop] updater:', e.message))
  void autoUpdater.checkForUpdatesAndNotify().catch((e) => console.error('[desktop] updater:', e.message))
}
