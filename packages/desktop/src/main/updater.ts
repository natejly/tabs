import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { redactToken } from './logic'

/**
 * Auto-update from the private GitHub releases of natejly/boathouse (same repo as publish in electron-builder.config.mjs).
 * Off unless the packaged app has BOATHOUSE_GH_TOKEN (a read-only token) in its environment. The token lives only in memory:
 * it is handed to setFeedURL at runtime (never written to app-update.yml or the bundle), and logs are redacted. Nothing is published from here.
 * Downloads are verified by Squirrel.Mac against the app's code signature, so updates only install on a signed build.
 */
export function startUpdater(): void {
  const token = process.env.BOATHOUSE_GH_TOKEN
  if (!app.isPackaged || !token) return
  const log = (m: unknown) => console.error('[desktop] updater:', redactToken(String(m), token))
  autoUpdater.logger = { info() {}, warn: log, error: log }
  autoUpdater.setFeedURL({ provider: 'github', owner: 'natejly', repo: 'boathouse', private: true, token })
  autoUpdater.on('error', (e) => log(e.message))
  void autoUpdater.checkForUpdatesAndNotify().catch((e) => log(e.message))
}
