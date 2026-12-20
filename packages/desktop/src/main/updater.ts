import { app, dialog, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { rememberSecret, redact } from '@boathouse/protocol/redact'
import { redactToken } from './logic'

/**
 * Auto-update from the private GitHub releases of natejly/boathouse (same repo as publish in electron-builder.config.mjs).
 * Off unless the packaged app has BOATHOUSE_GH_TOKEN (a read-only token) in its environment. The token lives only in memory:
 * it is handed to setFeedURL at runtime (never written to app-update.yml or the bundle), and logs are redacted. Nothing is published from here.
 * Channel: BOATHOUSE_UPDATE_CHANNEL=beta follows GitHub prereleases (feed file beta-mac.yml, falls back to latest-mac.yml); anything else is stable
 * (latest release only, latest-mac.yml). Setting `channel` makes electron-updater turn allowDowngrade on (so beta can move to a lower-versioned prerelease); a stable run never sets a channel, so a beta user moving back to stable needs a newer stable build.
 * Downloads are verified by Squirrel.Mac against the app's code signature, so updates only install on a signed build.
 */
export function startUpdater(): void {
  const token = process.env.BOATHOUSE_GH_TOKEN
  if (!app.isPackaged || !token) return
  rememberSecret(token)
  const log = (m: unknown) => console.error('[desktop] updater:', redact(redactToken(String(m), token)))
  autoUpdater.logger = { info() {}, warn: log, error: log }
  autoUpdater.setFeedURL({ provider: 'github', owner: 'natejly', repo: 'boathouse', private: true, token })
  if (process.env.BOATHOUSE_UPDATE_CHANNEL === 'beta') {
    autoUpdater.allowPrerelease = true
    autoUpdater.channel = 'beta'
  }
  autoUpdater.on('error', (e) => log(e.message))
  void autoUpdater.checkForUpdatesAndNotify().catch((e) => log(e.message))
}

/** App menu / Help > Check for Updates…: checks now and says the outcome in a dialog. Updates need a packaged, signed build with the feed token (see startUpdater), so a dev run says so. */
export async function checkForUpdatesNow(win: BrowserWindow | null): Promise<void> {
  const say = (message: string, detail?: string) => { const o = { type: 'info' as const, message, ...(detail ? { detail } : {}) }; return win && !win.isDestroyed() ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o) }
  if (!app.isPackaged || !process.env.BOATHOUSE_GH_TOKEN) { await say('Updates are not set up on this build.', 'Only a packaged Tabs with an update token checks for new versions.'); return }
  try {
    const r = await autoUpdater.checkForUpdates()
    const v = r?.updateInfo?.version
    await say(v && v !== app.getVersion() ? `Tabs ${v} is available.` : 'Tabs is up to date.', v && v !== app.getVersion() ? 'It downloads in the background and installs when you quit.' : `You have ${app.getVersion()}.`)
  } catch (e) { await say('Could not check for updates.', redact(redactToken(String((e as Error).message), process.env.BOATHOUSE_GH_TOKEN))) }
}
