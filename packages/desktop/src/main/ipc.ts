import { app, dialog, globalShortcut, ipcMain, nativeTheme, safeStorage, shell, systemPreferences, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { execFile } from 'node:child_process'
import { resume, stopAll } from './control'
import { getLocalToolPermission, getRemoteServer, setRemoteServer, getAdvancedMode, setAdvancedMode, isPermission, setLocalToolPermission, getVoice, setVoice, getOverlay, setOverlay } from './local-settings'
import { startLoopback } from './loopback'
import { readPackage } from './pkgpick'
import { normalizeServerUrl } from './remote'
import { machineId } from './daemon'
import { pairWithHome } from './pairing'
import * as tailscale from './tailscale'
import { remoteServer, serverToken, serverUrl, testServer } from './server'
import { confirmTouchId, createTouchId, macTouchId } from './touchid'
import { dataFile } from './paths'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createDelivered } from './deliver'
import { isWidgetUrl } from '@boathouse/protocol'
import { privacyPaneUrl } from './privacy'
import { openExternalSafe } from './window'
import { registerMeetings } from './meetings'
import type { Overlay } from './overlay'
import type { QuickEntry } from './quick-entry'
import type { VoiceOverlay } from './voiceOverlay'
import { createSpeaker, type ExecFileFn } from './voice'
import { startVoiceInput } from './voiceInput'

const MIC_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const INPUT_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'
// The quick-entry window shares the renderer bundle but may only call these.
const QUICK_CHANNELS = new Set(['desktop:getServerConnection', 'desktop:setTheme', 'voice:getSettings', 'voice:micStatus', 'voice:askMic', 'voice:openMicSettings', 'quick:hide', 'quick:openMain'])

const OVERLAY_CHANNELS = new Set(['desktop:getServerConnection', 'desktop:setTheme', 'overlay:hide', 'overlay:setCompact', 'overlay:captureScreen', 'overlay:openScreenSettings', 'overlay:openMain', 'overlay:getSettings'])
const VOICE_CHANNELS = new Set(['voice-overlay:cmd'])

export interface IpcDeps { quick: QuickEntry; overlay: Overlay; voice: VoiceOverlay; openMain: (agentId: string) => void }

/** `ready` resolves when the server is up (rejects if it could not be started). */
export function registerIpc(getWindow: () => BrowserWindow | null, ready: Promise<void>, deps: IpcDeps): { onClose: () => Promise<boolean> } {
  const handle = (channel: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const win = getWindow()
      const fromMain = !!win && event.sender === win.webContents
      const fromQuick = event.sender === deps.quick.window()?.webContents && QUICK_CHANNELS.has(channel)
      const fromOverlay = event.sender === deps.overlay.window()?.webContents && OVERLAY_CHANNELS.has(channel)
      const fromVoice = event.sender === deps.voice.window()?.webContents && VOICE_CHANNELS.has(channel)
      if (!fromMain && !fromQuick && !fromOverlay && !fromVoice) throw new Error('Untrusted sender')
      return fn(...args)
    })

  handle('desktop:getServerConnection', async () => {
    // Remote server down at startup: fail fast so the renderer shows the retry state; ensureServer keeps polling.
    if (remoteServer()) await Promise.race([ready, new Promise<void>((_, rej) => setTimeout(() => rej(new Error(`Can't reach ${serverUrl()} — retrying…`)), 3000))])
    else await ready
    return { url: serverUrl(), token: serverToken() }
  })
  handle('desktop:getLocalToolPermission', () => getLocalToolPermission())
  handle('desktop:setLocalToolPermission', (p) => {
    if (!isPermission(p)) throw new Error('Invalid permission')
    setLocalToolPermission(p)
  })
  handle('desktop:setTheme', (t) => {
    if (t !== 'dark' && t !== 'light' && t !== 'system') throw new Error('Invalid theme')
    nativeTheme.themeSource = t
  })
  // Touch ID (macOS) or a confirm dialog elsewhere; the device key is sealed with safeStorage and enrolled with the local server once.
  const keyFile = () => dataFile('touchid.key')
  const touchid = createTouchId({
    provider: process.platform === 'darwin'
      ? macTouchId(systemPreferences)
      : confirmTouchId(async (reason) => (await dialog.showMessageBox(getWindow()!, { type: 'question', message: reason, buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1 })).response === 0),
    local: () => !remoteServer() && safeStorage.isEncryptionAvailable(),
    key: {
      get: () => (existsSync(keyFile()) ? safeStorage.decryptString(readFileSync(keyFile())) : undefined),
      set: (k) => { writeFileSync(keyFile(), safeStorage.encryptString(k), { mode: 0o600 }); chmodSync(keyFile(), 0o600) },
    },
    post: async (path, body) => {
      const r = await fetch(`${serverUrl()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
      return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) }
    },
  })
  handle('desktop:touchidAvailable', () => touchid.available())
  handle('desktop:touchidApprove', (id, nonce, reason) => touchid.approve(String(id), String(nonce), String(reason).slice(0, 200)))
  handle('desktop:touchidReveal', (id, reason) => touchid.reveal(String(id), String(reason).slice(0, 200)))
  handle('desktop:getAdvancedMode', () => getAdvancedMode())
  handle('desktop:setAdvancedMode', (v) => {
    if (typeof v !== 'boolean') throw new Error('Invalid value')
    setAdvancedMode(v)
  })
  handle('desktop:getRemoteServer', () => getRemoteServer())
  handle('desktop:setRemoteServer', (s) => {
    if (s === null) return setRemoteServer(null)
    const n = normalizeServerUrl(String(s?.url))
    if ('error' in n) throw new Error(n.error)
    if (typeof s.token !== 'string' || !s.token.trim()) throw new Error('Token is required')
    setRemoteServer({ url: n.url, token: s.token.trim() })
  })
  handle('desktop:testRemoteServer', (s) => testServer(String(s?.url), String(s?.token ?? '').trim()))
  handle('desktop:tailscaleStatus', () => tailscale.status())
  handle('desktop:tailscaleServe', () => tailscale.serve())
  handle('desktop:tailscaleIp', () => tailscale.tailscaleIp())
  handle('desktop:tailscaleReachable', (ip) => {
    const u = new URL(serverUrl())
    return tailscale.reachable(String(ip ?? ''), u.port || String(process.env.PORT ?? 4000))
  })
  handle('desktop:pairWithHome', (s) => pairWithHome(s))
  handle('desktop:machineId', () => machineId())
  handle('desktop:stopAll', () => stopAll())
  handle('desktop:resume', () => resume())
  handle('desktop:pickFolder', async () => {
    const win = getWindow()
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  handle('desktop:pickPackage', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, { properties: ['openFile', 'openDirectory'], filters: [{ name: 'Plugin package (folder or .zip)', extensions: ['zip'] }] })
    return r.canceled || !r.filePaths[0] ? null : readPackage(r.filePaths[0])
  })
  let pending: Awaited<ReturnType<typeof startLoopback>> | null = null
  handle('desktop:oauthListen', async () => {
    pending?.close() // a restarted sign-in must not leave the previous listener open
    pending = await startLoopback()
    return { redirectUri: pending.redirectUri }
  })
  handle('desktop:oauthResult', async (url) => {
    const l = pending
    if (!l) throw new Error('Start sign-in first')
    pending = null
    if (typeof url !== 'string' || !url.startsWith('https://') || !openExternalSafe(url)) throw new Error('Unsupported URL')
    return l.result
  })
  const delivered = createDelivered({
    pickSavePath: async (name) => {
      const r = await dialog.showSaveDialog(getWindow()!, { defaultPath: path.join(app.getPath('downloads'), name) })
      return r.canceled ? undefined : r.filePath
    },
    write: async (file, data) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data) },
    exists: existsSync,
    reveal: (file) => shell.showItemInFolder(file),
    scratchDir: () => path.join(app.getPath('userData'), 'Delivered'),
  })
  handle('desktop:saveDelivered', (key, name, data) => delivered.save(key, name, data))
  handle('desktop:revealPath', (file) => {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !existsSync(file)) return false
    shell.showItemInFolder(file)
    return true
  })
  handle('desktop:openPath', async (file) => {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !existsSync(file)) return false
    return !(await shell.openPath(file))
  })
  handle('desktop:revealDelivered', (key, name, data) => delivered.reveal(key, name, data))
  handle('desktop:openWidgetUrl', (url) => {
    if (!isWidgetUrl(url) || !openExternalSafe(url)) throw new Error('Unsupported URL')
  })
  // Fixed macOS Settings URLs only; opened directly so the OPEN_EXTERNALLY allowlist in window.ts stays narrow.
  handle('desktop:openPrivacyPane', async (pane) => {
    const url = privacyPaneUrl(pane)
    if (!url) throw new Error('Unsupported pane')
    await shell.openExternal(url)
  })
  handle('desktop:openExternal', (url) => {
    if (typeof url !== 'string' || !openExternalSafe(url)) throw new Error('Unsupported URL')
  })

  // ---- voice ----
  const speaker = createSpeaker({
    execFile: execFile as unknown as ExecFileFn,
    getVoice: () => getVoice().sayVoice,
    getWpm: () => getVoice().speechWpm,
    locale: app.getLocale(),
  })
  handle('voice:getSettings', () => getVoice())
  const input = startVoiceInput({ getWindow, shortcut: globalShortcut })
  handle('voice:setSettings', (patch) => {
    const cur = getVoice()
    // Register the new shortcut first; on failure nothing is persisted and the old binding stays.
    const r = setVoice(patch, (accel) => (accel === cur.shortcut ? { ok: true } : deps.quick.setShortcut(accel)))
    if (r.ok) input.sync()
    return r.ok ? { ok: true, settings: r.settings } : { ok: false, error: r.error, settings: cur }
  })
  handle('voice:pttMode', () => input.mode())
  handle('voice:openInputSettings', async () => { if (process.platform === 'darwin') await shell.openExternal(INPUT_PANE) })
  handle('voice:micStatus', () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'))
  handle('voice:askMic', () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : true))
  handle('voice:openMicSettings', async () => { if (process.platform === 'darwin') await shell.openExternal(MIC_PANE) })
  handle('voice:say', (text) => speaker.say(String(text)))
  handle('voice:stopSaying', () => speaker.stop())
  handle('voice:listVoices', () => speaker.listVoices())
  handle('voice-overlay:sync', (state) => { if (state && typeof state === 'object') deps.voice.sync(state as { active?: boolean; agentId?: string | null }) })
  handle('voice-overlay:cmd', (cmd) => { if (typeof cmd === 'string') deps.voice.command(cmd) })
  handle('quick:hide', () => deps.quick.hide())
  handle('quick:openMain', (agentId) => {
    if (typeof agentId !== 'string' || !agentId) throw new Error('Invalid Bot')
    deps.quick.hide()
    deps.openMain(agentId)
  })
  // ---- meeting overlay ----
  handle('overlay:hide', () => deps.overlay.hide())
  handle('overlay:setCompact', (on) => {
    if (typeof on !== 'boolean') throw new Error('Invalid value')
    deps.overlay.setCompact(on)
  })
  handle('overlay:captureScreen', () => deps.overlay.captureScreen())
  handle('overlay:openScreenSettings', () => deps.overlay.openScreenSettings())
  handle('overlay:openMain', () => deps.overlay.openMain())
  handle('overlay:toggle', () => deps.overlay.toggle())
  handle('overlay:show', () => deps.overlay.show())
  handle('overlay:isVisible', () => deps.overlay.isVisible())
  handle('overlay:getSettings', () => getOverlay())
  handle('overlay:setSettings', (patch) => {
    const cur = getOverlay()
    const r = setOverlay(patch, (k, accel) => deps.overlay.setShortcut(k, accel))
    if (r.ok) deps.overlay.applySettings(r.settings)
    return r.ok ? { ok: true, settings: r.settings } : { ok: false, error: r.error, settings: cur }
  })
  app.on('before-quit', () => { speaker.stop(); input.stop() })

  return registerMeetings(handle, getWindow)
}
