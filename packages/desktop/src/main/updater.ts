import { app, BrowserWindow, dialog, powerMonitor, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { DesktopUpdateStatus, UpdateChannel } from '@boathouse/protocol'
import { rememberSecret, redact } from '@boathouse/protocol/redact'
import { t } from '../shared/i18n'
import path from 'node:path'
import { redactToken } from './logic'
import { checkedToken, serverUrl } from './server'
import { newerBuild, readSource, updateCommand } from './updaterLinux'
import { channelFrom, channelOptions, checkDue, dialogFor, UPDATE_CHECK_MS, onWrongTrack, RELEASES, reduce } from './updaterLogic'

/**
 * Auto-update from the private GitHub releases of natejly/tabs (same repo as publish in electron-builder.config.mjs).
 * Off unless the packaged app has BOATHOUSE_GH_TOKEN (a read-only token) in its environment. The token lives only in memory:
 * it is handed to setFeedURL at runtime (never written to app-update.yml or the bundle), and logs are redacted. Nothing is published from here.
 * Track: Settings > About (the `updateChannel` setting; BOATHOUSE_UPDATE_CHANNEL=beta is the old switch) picks Stable (the latest release) or Nightly
 * (GitHub prereleases). Both read latest-mac.yml from that release: the private-repo provider asks for no other name. Setting a channel makes electron-updater turn allowDowngrade on; a Stable run never sets one, so a Nightly copy moving back to Stable needs a newer stable build.
 * Downloads are verified by Squirrel.Mac against the app's code signature, so updates only install on a signed build.
 * The check never downloads on its own through the menu or About (they ask first); the launch check downloads in the background so Restart is one click.
 */
const token = process.env.BOATHOUSE_GH_TOKEN
let status: DesktopUpdateStatus = { phase: 'idle', version: '', channel: 'stable' }
let wired = false
const log = (m: unknown) => console.error('[desktop] updater:', redact(redactToken(String(m), token ?? '')))

const publish = (next: DesktopUpdateStatus): DesktopUpdateStatus => {
  status = next
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('desktop:updateStatus', status)
  return status
}
export const updateStatus = (): DesktopUpdateStatus => ({ ...status, version: app.getVersion() })

async function readChannel(): Promise<UpdateChannel> {
  try {
    const r = await fetch(`${serverUrl()}/api/settings`, { headers: { authorization: `Bearer ${await checkedToken()}` }, signal: AbortSignal.timeout(3000) })
    if (r.ok) return channelFrom(((await r.json()) as { updateChannel?: unknown }).updateChannel, process.env.BOATHOUSE_UPDATE_CHANNEL)
  } catch { /* server down: the env switch */ }
  return channelFrom(undefined, process.env.BOATHOUSE_UPDATE_CHANNEL)
}

function wire(): void {
  if (wired) return
  wired = true
  autoUpdater.logger = { info() {}, warn: log, error: log }
  autoUpdater.autoDownload = false
  autoUpdater.setFeedURL({ provider: 'github', owner: 'natejly', repo: 'tabs', private: true, token: token! })
  for (const ev of ['checking-for-update', 'update-available', 'update-not-available', 'download-progress', 'update-downloaded'] as const)
    autoUpdater.on(ev, (info: { version?: string; percent?: number }) => publish(reduce(updateStatus(), ev, info)))
  autoUpdater.on('error', (e) => { log(e.message); publish(reduce(updateStatus(), 'error', { message: redactToken(e.message, token ?? '') })) })
}

/** Runs a check. A copy that cannot update itself says why (phase manual) instead of failing. */
export async function checkForUpdates(): Promise<DesktopUpdateStatus> {
  const channel = await readChannel()
  const base = { ...updateStatus(), channel }
  if (!app.isPackaged) return publish({ ...base, phase: 'manual', manual: 'unpackaged' })
  if (process.platform === 'linux') return checkLinux(base)
  if (!token) return publish({ ...base, phase: 'manual', manual: 'no-token' })
  rememberSecret(token)
  wire()
  const o = channelOptions(channel)
  autoUpdater.allowPrerelease = o.allowPrerelease
  if (o.channel) autoUpdater.channel = o.channel
  publish({ ...base, phase: 'checking' })
  try {
    const r = await autoUpdater.checkForUpdates()
    // a prerelease copy on Stable sees no newer stable: that is a track question, not "up to date"
    if (status.phase === 'up-to-date' && onWrongTrack(app.getVersion(), channel)) publish({ ...updateStatus(), phase: 'manual', manual: 'track' })
    else if (!r && status.phase === 'checking') publish({ ...updateStatus(), phase: 'up-to-date', checkedAt: Date.now() })
  } catch (e) { log((e as Error).message) /* the error event already published it */ }
  return updateStatus()
}
async function checkLinux(base: DesktopUpdateStatus): Promise<DesktopUpdateStatus> {
  const source = readSource(path.dirname(process.execPath))
  const { next: _n, how: _h, error: _e, ...rest } = base
  const how = updateCommand(source?.root)
  if (!source) return publish({ ...rest, phase: 'manual', manual: 'linux', how })
  publish({ ...rest, phase: 'checking' })
  try {
    const next = await newerBuild(source)
    return publish(next ? { ...rest, phase: 'manual', manual: 'linux', next, how, checkedAt: Date.now() } : { ...rest, phase: 'up-to-date', checkedAt: Date.now() })
  } catch (e) {
    log((e as Error).message)
    return publish({ ...rest, phase: 'error', error: t('Could not ask the source folder for new builds. To update, run: {how}', { how }), checkedAt: Date.now() })
  }
}

export async function downloadUpdate(): Promise<DesktopUpdateStatus> {
  if (status.phase === 'available') { try { await autoUpdater.downloadUpdate() } catch (e) { log((e as Error).message) } }
  return updateStatus()
}
export const installUpdate = (): void => { if (status.phase === 'ready') autoUpdater.quitAndInstall() }

/** Application menu > Check for Updates…: runs the check and shows a native dialog for the outcome; Download and Restart act from the dialog. */
export async function checkFromMenu(parent?: BrowserWindow | null): Promise<void> {
  let s = await checkForUpdates()
  for (let guard = 0; guard < 3; guard++) {
    const d = dialogFor(s)
    if (!d) return
    const opts = { type: 'info' as const, message: d.message, detail: d.detail, buttons: d.buttons, defaultId: d.def, cancelId: d.buttons.length - 1 }
    const { response } = parent && !parent.isDestroyed() ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts)
    const act = d.actions[response]
    if (act === 'open-releases') void shell.openExternal(RELEASES)
    else if (act === 'install') installUpdate()
    else if (act === 'retry') { s = await checkForUpdates(); continue }
    else if (act === 'download') { void downloadUpdate(); s = { ...updateStatus(), phase: 'downloading' }; continue }
    return
  }
}

/** Launch: a quiet check that downloads in the background, so the About page and the sidebar already know. Nothing without the feed token. */
export function startUpdater(): void {
  if (!app.isPackaged || !token) return
  let lastAt: number | undefined
  const quietCheck = () => {
    lastAt = Date.now()
    if (status.phase === 'downloading' || status.phase === 'ready') return // already have one on the way
    void checkForUpdates().then((s) => { if (s.phase === 'available') void downloadUpdate() }).catch((e) => log(e.message))
  }
  quietCheck()
  setInterval(quietCheck, UPDATE_CHECK_MS).unref()
  powerMonitor.on('resume', () => { if (checkDue(lastAt, Date.now())) quietCheck() })
}

/** Help > Check for Updates… (the entry the Window/Help menu work added): the same check and dialogs as the app menu. */
export const checkForUpdatesNow = (win: BrowserWindow | null): Promise<void> => checkFromMenu(win)
