import { execFile } from 'node:child_process'
import { app, clipboard, ClipboardItem, dialog, nativeImage, Notification, ipcMain, shell, systemPreferences, BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { resume, stopAll } from './control'
import { getLocalToolPermission, getRemoteServer, getBackendState, addBackend, renameBackend, setBackendRoutes, setBackendPinned, getDevMode, setDevMode, getRemoteOnly, setRemoteOnly, isPermission, setLocalToolPermission, getQuickShortcut, setQuickShortcut, setSavedTheme } from './local-settings'
import { confined, installedEditors, openInEditor, remoteEditorUrl } from './openInEditor'
import { copyToDownloads, readTextFileCapped } from './fileOps'
import { copyable, copyFile } from './copyFile'
import { cliAddToPath, cliInstall, cliStatus, cliUninstall, realDeps } from './cliCommand'
import { checkForUpdates, downloadUpdate, installUpdate, updateStatus } from './updater'
import { officeExternal } from './officeExternal'
import { chromeLauncher, openInChrome } from './chromeHandoff'
import { checkPorts, startLoopback } from './loopback'
import { readPackage } from './pkgpick'
import { hostSignals } from './hostSignals'
import { machineId } from './daemon'
import { askPairBack, autoPairNow, canUseThis, joinNodes, mintJoin, nearby, pairWithHome, phonePaired, removeServer, serving as localServing, takePairAddress } from './pairing'
import { enableServing, endAccess, localComputers, mintComputerCode, servingStatus, setAutoPair } from './localserving'
import * as tailscale from './tailscale'
import { refreshDeviceToken } from './authRefresh'
import { adoptRemoteToken, checkedToken, homeAnswers, localAnswerer, readLocalToken, remoteServer, runningBackendId, serverUrl, windowToken, workspace } from './server'
import { toViews, cleanRoutes } from './backends'
import { checkAddresses, defaultProbe, deviceProof, diagnose, raceRoutes, verifyDevice, type Probe } from './connection'
import { LOCAL_URL } from './remote'
import { relaunchInto, retryHomeNow, switchBackend, tryHomeAgain } from './workspaceMain'
import { confirmTouchId, createTouchId, macTouchId } from './touchid'
import { dataFile, repoRoot } from './paths'
import { emitState, state } from './state'
import { writeFileAtomic } from './jsonFile'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseAssets, writeAssets, parseExport, pdfPageSize } from './exportdoc'
import { CANVAS_CSP, registerSnippet, tsxShell, withRtcStub } from './canvas'
import { createDelivered } from './deliver'
import { fetchToFile } from './saveStream'
import { isWidgetUrl, THEMES } from '@tabs/protocol'
import { privacyPaneUrl } from './privacy'
import { showPermissionHelper } from './permHelper'
import { filesState, micState, notifState } from './permsProbe'
import { homedir } from 'node:os'
import type { PermKind } from '@tabs/protocol'
import { openExternalSafe, setAppTheme } from './window'
import { registerSitePermsIpc } from './sitePermsMain'
import { webZoom } from './webZoom'
import { omniboxClipboardText, omniboxSuggest } from './omnibox'
import { ownerGoogleSignedIn, webFavicon, webPageIcon, webAppearance, webCapture, webHoverInfo, webDev, webGoToIndex, webNavList, webPageText, webPick, webPinned, webPickWheel, webShot, webStyle, webShare, webTake } from './web'
import { WEB_DEV, type WebDev } from './webMenuLogic'
import { endTask, listTasks } from './taskManager'
import { showNativeMenu } from './nativeMenu'
import { type NativeItem } from '../shared/nativeMenu'
import { registerChromeOwner } from './chromeOwner'
import { registerWebProfiles } from './webProfiles'
import { registerPasskeys } from './passkeys'
import { registerBotLoginCopy } from './botLoginCopy'
import { sealer } from './seal'
import { nativeNote } from './notify'
import type { Overlay } from './overlay'
import type { QuickEntry } from './quick-entry'
import type { PopOuts } from './popout'
import { relocalizeMenu } from './appKeys'
import { LOCALES, loadLocale, setLocale } from '../shared/i18n'
/** A path with every link resolved, for the checks that judge where a file really is. */
const realOf = (f: string): string | undefined => { try { return realpathSync.native(f) } catch { return undefined } }

// The quick-entry window shares the renderer bundle but may only call these.
const QUICK_CHANNELS = new Set(['desktop:getServerConnection', 'desktop:setTheme', 'quick:hide', 'quick:openMain', 'quick:resize'])

const OVERLAY_CHANNELS = new Set(['desktop:getServerConnection', 'desktop:setTheme', 'overlay:hide', 'overlay:setCompact', 'overlay:captureScreen', 'overlay:openScreenSettings', 'overlay:openMain', 'overlay:getSettings'])

/** A pop-out window shows one doc/canvas/file: it may read its server connection, theme, tsx canvas shell, open links, and dock. */
export const POPOUT_CHANNELS = new Set(['desktop:getServerConnection', 'desktop:setTheme', 'desktop:canvasPage', 'desktop:canvasSnippet', 'desktop:openExternal', 'desktop:dock', 'desktop:exportDoc', 'desktop:saveDelivered', 'desktop:revealDelivered', 'desktop:revealPath', 'desktop:downloadFile', 'desktop:startFileDrag', 'desktop:openInEditor'])

/** Prints a standalone html page to PDF in a hidden, sandboxed, script-less-for-the-app window (embedded canvases still run in their own sandboxed frames). */
async function htmlToPdf(html: string): Promise<Buffer> {
  const dir = mkdtempSync(path.join(tmpdir(), 'tabs-export-'))
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'export-pdf' } })
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.on('will-frame-navigate', (e) => { if (!/^(about:|data:|blob:)/.test(e.url) && e.url !== pageUrl) e.preventDefault() })
    // file:// loads fire no response headers (no onHeadersReceived), so the CSP rides in a <meta>, same policy as canvases but embedded frames (srcdoc) allowed.
    const csp = CANVAS_CSP.replace("frame-src 'none'", 'frame-src about: data: blob:')
    const pageUrl = pathToFileURL(path.join(dir, 'doc.html')).href
    writeFileSync(path.join(dir, 'doc.html'), `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}">${withRtcStub(html)}`)
    await win.loadFile(path.join(dir, 'doc.html'))
    // wait for fonts and images, then a beat for embedded frames to paint
    await Promise.race([win.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => {}))]).then(() => true)').catch(() => {}), new Promise((r) => setTimeout(r, 5000))])
    await new Promise((r) => setTimeout(r, 300))
    return await win.webContents.printToPDF({ printBackground: true, pageSize: pdfPageSize(app.getLocale()) })
  } finally { win.destroy(); rmSync(dir, { recursive: true, force: true }) }
}

/** `this` is the call's event: `this.sender` is the window that asked (any of the app's windows may). */
export type IpcHandle = (channel: string, fn: (this: IpcMainInvokeEvent, ...args: any[]) => unknown) => void
/** A chat, session or tab window runs the app, so it may call what the main window may, except what describes the main window itself (its visible chat, its coding tabs) or changes where the app runs. */
export const MAIN_ONLY_CHANNELS = new Set(['desktop:setVisibleChat', 'desktop:setViewingCode', 'desktop:setCodeUnread', 'desktop:switchBackend', 'desktop:removeBackend', 'desktop:endAccess', 'desktop:workLocally', 'desktop:setDevMode', 'desktop:setRemoteOnly', 'snapShot:getSettings', 'snapShot:setSettings', 'snapShot:capture', 'snapShot:permissions'])

export interface IpcDeps { quick: QuickEntry; popouts: PopOuts; overlay: () => Overlay | null; openMain: (agentId: string) => void; syncPlugins: () => Promise<void> | void; /** File > Open File…: pick an HTML file and open it as a page tab. */ openFile: () => void }

/** `ready` resolves when the server is up (rejects if it could not be started). */
export function registerIpc(getWindow: () => BrowserWindow | null, ready: Promise<void>, deps: IpcDeps): { handle: IpcHandle } {
  const handle: IpcHandle = (channel, fn) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const win = getWindow()
      const fromMain = !!win && event.sender === win.webContents
      const fromQuick = event.sender === deps.quick.window()?.webContents && QUICK_CHANNELS.has(channel)
      const ov = deps.overlay()
      const fromOverlay = !!ov && event.sender === ov.window()?.webContents && OVERLAY_CHANNELS.has(channel)
      const fromPop = !!deps.popouts.owns(event.sender) && (POPOUT_CHANNELS.has(channel) || (deps.popouts.isApp(event.sender) && !MAIN_ONLY_CHANNELS.has(channel)))
      if (!fromMain && !fromQuick && !fromOverlay && !fromPop) throw new Error('Untrusted sender')
      return fn.apply(event, args)
    })

  handle('desktop:getServerConnection', async () => {
    // Remote server down at startup: fail fast so the renderer shows the retry state; ensureServer keeps polling.
    const target = serverUrl() // read now: the run may go local while this waits
    if (remoteServer()) await Promise.race([ready, new Promise<void>((_, rej) => setTimeout(() => rej(new Error(`Can't reach ${target} — retrying…`)), 3000))])
    else await ready
    return { url: serverUrl(), token: windowToken(), workspace: workspace() }
  })
  handle('desktop:tryHome', () => tryHomeAgain())
  handle('desktop:retryHomeNow', () => retryHomeNow())
  handle('desktop:workLocally', () => relaunchInto('local'))
  handle('desktop:setVisibleChat', (id) => { state.visibleChat = typeof id === 'string' ? id : null })
  handle('desktop:setViewingCode', (ids) => { state.viewingCode = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, 8) : [] })
  handle('desktop:setCodeUnread', (n) => { state.unreadCode = typeof n === 'number' && n > 0 ? Math.min(Math.floor(n), 999) : 0; emitState() })
  handle('desktop:getLocalToolPermission', () => getLocalToolPermission())
  handle('desktop:setLocalToolPermission', (p) => {
    if (!isPermission(p)) throw new Error('Invalid permission')
    setLocalToolPermission(p)
  })
  handle('desktop:setLocale', async (id) => { // the interface language: native menus follow it (renderer: context.tsx)
    const l = LOCALES.find((x) => x.id === id)
    if (!l) throw new Error('Invalid language')
    await loadLocale(l.id)
    setLocale(l.id)
    relocalizeMenu()
  })
  handle('desktop:setGlass', (on) => deps.quick.setGlass(on === true))
  handle('desktop:setTheme', (t) => {
    if (t !== 'system' && !THEMES.some((x) => x.id === t)) throw new Error('Invalid theme')
    setSavedTheme(setAppTheme(t)) // native chrome follows the theme's light/dark base, or the OS; the next launch paints its window background from it
  })
  // Touch ID (macOS) or a confirm dialog elsewhere; the device key is sealed with safeStorage and enrolled with the local server once.
  const keyFile = () => dataFile('touchid.key')
  const touchid = createTouchId({
    provider: process.platform === 'darwin'
      ? macTouchId(systemPreferences)
      : confirmTouchId(async (reason) => (await dialog.showMessageBox(getWindow()!, { type: 'question', message: reason, buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1 })).response === 0),
    local: async () => !remoteServer() && (await sealer.available()),
    key: {
      get: async () => (existsSync(keyFile()) ? sealer.open(readFileSync(keyFile())) : undefined),
      set: async (k) => writeFileAtomic(keyFile(), await sealer.seal(k)),
    },
    post: async (path, body) => {
      const r = await fetch(`${serverUrl()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${await checkedToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
      return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) }
    },
  })
  handle('desktop:touchidAvailable', () => touchid.available())
  handle('desktop:touchidApprove', (id, nonce, reason, hash) => touchid.approve(String(id), String(nonce), String(reason).slice(0, 200), String(hash ?? '')))
  handle('desktop:touchidReveal', (id, reason) => touchid.reveal(String(id), String(reason).slice(0, 200)))
  handle('desktop:touchidAuthorize', (id, reason) => touchid.authorize(String(id), String(reason).slice(0, 200)))
  handle('desktop:getDevMode', () => getDevMode())
  handle('desktop:appVersion', () => app.getVersion())
  handle('desktop:updateStatus', () => updateStatus())
  handle('desktop:updateCheck', () => checkForUpdates())
  handle('desktop:updateDownload', () => downloadUpdate())
  handle('desktop:updateInstall', () => installUpdate())
  const cli = () => realDeps({ packaged: app.isPackaged, resources: process.resourcesPath, repoRoot: repoRoot() })
  handle('desktop:cliStatus', () => cliStatus(cli()))
  handle('desktop:cliInstall', () => cliInstall(cli()))
  handle('desktop:cliUninstall', () => cliUninstall(cli()))
  handle('desktop:cliAddToPath', () => cliAddToPath(cli()))
  handle('desktop:setDevMode', (v) => {
    if (typeof v !== 'boolean') throw new Error('Invalid value')
    setDevMode(v)
  })
  handle('desktop:getRemoteOnly', () => getRemoteOnly())
  handle('desktop:setRemoteOnly', (v) => {
    if (typeof v !== 'boolean') throw new Error('Invalid value')
    setRemoteOnly(v)
  })
  handle('desktop:getRemoteServer', () => { const r = getRemoteServer(); return r && { url: r.url } }) // never the token
  handle('desktop:listBackends', () => { const { backends, activeId } = getBackendState(); return toViews(backends, activeId, runningBackendId()) })
  handle('desktop:backendStatus', async () => {
    const { backends } = getBackendState()
    return Object.fromEntries(await Promise.all(backends.map(async (b) => [b.id, (await homeAnswers(b.kind === 'local' ? LOCAL_URL : b.url, 2000)) ? 'online' : 'offline'] as const)))
  })
  handle('desktop:switchBackend', (id) => switchBackend(String(id)))
  handle('desktop:renameBackend', (id, name) => (renameBackend(String(id), String(name)) ? { ok: true } : { ok: false, error: 'Could not rename that backend.' }))
  handle('desktop:removeBackend', (id, end) => removeServer(String(id), end === true))
  handle('desktop:canUseThis', (id) => canUseThis(String(id)))
  handle('desktop:endAccess', async (id) => { try { await endAccess(localServing, String(id)); return { ok: true } } catch (e) { return { ok: false, error: (e as Error).message } } })
  handle('desktop:diagnoseBackend', async (id) => {
    const b = getBackendState().backends.find((x) => x.id === String(id))
    if (!b) throw new Error('Unknown server')
    const local = b.kind === 'local'
    const url = local ? LOCAL_URL : b.url
    const token = local ? readLocalToken() : b.token
    // Another program may have this computer's port: that is not the server, and it gets no token.
    const probe: Probe = async (u, o) => { const who = local ? await localAnswerer() : 'ours'; return who === 'ours' ? defaultProbe(u, o) : { ok: false, reason: who === 'nobody' ? 'refused' : 'other', rttMs: 0 } }
    return diagnose({ name: b.name, url, token }, {
      probe,
      tailscale: tailscale.status,
      devices: async (u, t) => { const r = await fetch(`${u}/api/devices`, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(4000) }); return r.ok ? { list: (await r.json()) as { kind?: string; online?: boolean }[] } : { status: r.status } },
    })
  })
  handle('desktop:probeRoutes', (id) => {
    const b = getBackendState().backends.find((x) => x.id === String(id))
    return raceRoutes(b ? [b.kind === 'local' ? LOCAL_URL : b.url, ...(b.routes ?? [])] : [], undefined, undefined, b?.kind === 'remote' ? (u) => verifyDevice(u, b.token) : undefined)
  })
  handle('desktop:setBackendRoutes', async (id, routes) => {
    const b = getBackendState().backends.find((x) => x.id === String(id) && x.kind === 'remote')
    const c = b ? cleanRoutes('', Array.isArray(routes) ? routes : []) : { routes: [], error: 'Unknown server' }
    const error = c.error ?? (await checkAddresses(b!, c.routes, (u) => deviceProof(u, b!.token)))
    return error || !setBackendRoutes(String(id), c.routes) ? { ok: false, error: error ?? 'Could not save the addresses.' } : { ok: true }
  })
  handle('desktop:pinBackend', (id, pinned) => ({ ok: setBackendPinned(String(id), pinned === true) }))
  handle('desktop:tailscaleStatus', () => tailscale.status())
  handle('desktop:tailscaleUnserve', () => tailscale.unserve())
  handle('desktop:tailscaleIp', () => tailscale.tailscaleIp())
  handle('desktop:tailscaleReachable', (ip) => {
    const u = new URL(serverUrl())
    return tailscale.reachable(String(ip ?? ''), u.port || String(process.env.PORT ?? 4000))
  })
  handle('desktop:tailnetComputers', () => nearby())
  handle('desktop:pairWithHome', (s) => pairWithHome(s))
  handle('desktop:pairBack', (id) => askPairBack(String(id)))
  handle('desktop:refreshAuth', () => refreshDeviceToken({
    remote: () => remoteServer(),
    fetch,
    persist: (url, token) => { const b = getBackendState().backends.find((x) => x.kind === 'remote' && (x.url === url || x.routes?.includes(url))); if (b) addBackend({ url: b.url, token, name: b.name, grant: b.grant, secrets: b.secrets }) },
    adopt: adoptRemoteToken,
  }))
  handle('desktop:mintJoinBundle', (first) => mintJoin(first === true))
  handle('desktop:phonePaired', () => phonePaired())
  handle('desktop:localServing', () => servingStatus(localServing))
  handle('desktop:localServe', async () => { const s = await enableServing(localServing); void autoPairNow(); return s })
  handle('desktop:localAutoPair', async (on) => { const s = await setAutoPair(localServing, on === true); void autoPairNow(); return s })
  handle('desktop:mintComputerCode', () => mintComputerCode(localServing))
  handle('desktop:localComputers', () => localComputers(localServing))
  handle('desktop:takePairAddress', () => takePairAddress())
  handle('desktop:joinNodes', (link) => joinNodes(String(link)))
  handle('desktop:machineId', () => machineId())
  // First-run permissions. Notifications can only be probed by showing one, so `notified` remembers that for this run.
  let notified = false
  const permsStatus = () => ({
    mic: micState(process.platform, process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'),
    notifications: notifState(Notification.isSupported(), notified),
    files: filesState(process.platform, homedir()),
  })
  handle('perms:status', () => permsStatus())
  handle('perms:ask', async (kind: PermKind) => {
    if (kind === 'mic') { if (process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone') }
    else if (kind === 'notifications') {
      if (Notification.isSupported()) { nativeNote({ title: 'Tabs', body: 'Notifications are on.' }, {}, () => { notified = false }).show(); notified = true }
    } else if (kind === 'files') {
      if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles')
    } else throw new Error('unknown permission')
    return permsStatus()
  })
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
  handle('desktop:oauthListen', async (ports?: unknown) => {
    pending?.close() // a restarted sign-in must not leave the previous listener open
    pending = await startLoopback(undefined, undefined, checkPorts(ports)) // a bad `ports` from the renderer is ignored, not trusted
    return { redirectUri: pending.redirectUri }
  })
  handle('desktop:oauthResult', async (url) => {
    const l = pending
    if (!l) throw new Error('Start sign-in first')
    pending = null
    if (typeof url !== 'string' || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url) || !openExternalSafe(url)) throw new Error('Unsupported URL')
    try { const s = new URL(url).searchParams.get('state'); if (s) l.expectState(s) } catch { /* not a URL: refused above */ }
    return l.result
  })
  const delivered = createDelivered({
    pickSavePath: async (name) => {
      const r = await dialog.showSaveDialog(getWindow()!, { defaultPath: path.join(app.getPath('downloads'), name) })
      return r.canceled ? undefined : r.filePath
    },
    write: async (file, data) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data) },
    fetch: async (file, from) => { await fetchToFile(file, serverUrl(), checkedToken(), from) },
    exists: existsSync,
    reveal: (file) => shell.showItemInFolder(file),
    scratchDir: () => path.join(app.getPath('userData'), 'Delivered'),
  })
  handle('desktop:exportDoc', async (name, format, payload, assets) => {
    const x = parseExport(name, format, payload)
    const r = await dialog.showSaveDialog(getWindow()!, { defaultPath: path.join(app.getPath('downloads'), x.file), filters: [{ name: x.label, extensions: [x.ext] }] })
    if (r.canceled || !r.filePath) return false
    writeFileSync(r.filePath, x.ext === 'pdf' ? await htmlToPdf(x.payload) : x.payload)
    if (x.ext === 'md') writeAssets(path.dirname(r.filePath), parseAssets(assets)) // images beside the .md at their relative paths; one already there stays
    return true
  })
  handle('desktop:canvasSnippet', (html: unknown) => registerSnippet(html)) // an html preview block's page address (canvas.ts)
  handle('desktop:canvasPage', (js: string) => { try { return tsxShell(js, readFileSync(path.join(app.getAppPath(), 'out/canvas-kit/runtime.js'), 'utf8')) } catch { return null } })
  handle('desktop:saveDelivered', (key, name, data) => delivered.save(key, name, data))
  handle('desktop:hostSignals', () => hostSignals())
  handle('desktop:revealPath', (file) => {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !existsSync(file)) return false
    shell.showItemInFolder(file)
    return true
  })
  // Copy file: the file itself on the clipboard, from the same roots as a file drag. `canCopyFile` answers for a menu, which leaves the row out for a folder or a file it may not take.
  handle('desktop:canCopyFile', async (file) => !!(await copyable(file, { roots: [homedir(), tmpdir()] })))
  handle('desktop:copyFile', (file) => copyFile(file, { roots: [homedir(), tmpdir()], platform: process.platform, write: (formats) => clipboard.write([new ClipboardItem(formats)]) }))
  // A drag of one or several tree rows, or a chat file chip or link, out to Finder or another app (webContents.startDrag); each must be an existing absolute file.
  handle('desktop:startFileDrag', async (file) => {
    const files = [...new Set((Array.isArray(file) ? file : [file]).slice(0, 50))]
    if (!files.length || !files.every((f) => typeof f === 'string' && path.isAbsolute(f) && existsSync(f) && !statSync(f).isDirectory() && confined(f, [homedir(), tmpdir()], realOf))) return false // the same roots as Open, judged by real path: a link cannot hand out a file from elsewhere
    const icon = await app.getFileIcon(files[0], { size: 'small' }).catch(() => nativeImage.createEmpty())
    getWindow()?.webContents.startDrag({ file: files[0], ...(files.length > 1 ? { files } : {}), icon: icon.isEmpty() ? nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==') : icon })
    return true
  })
  const office = officeExternal({
    tmp: tmpdir(),
    mkdir: (d) => mkdirSync(d, { recursive: true, mode: 0o700 }),
    write: (f, data) => writeFileSync(f, data, { mode: 0o600 }),
    read: (f) => readFileSync(f),
    stat: (f) => { try { const s = statSync(f); return { mtimeMs: s.mtimeMs, size: s.size } } catch { return undefined } },
    rm: (d) => rmSync(d, { recursive: true, force: true }),
    list: (root) => { try { return readdirSync(root).map((n) => path.join(root, n)).flatMap((dir) => { try { return [{ dir, mtimeMs: statSync(dir).mtimeMs }] } catch { return [] } }) } catch { return [] } },
    openPath: (f) => shell.openPath(f),
    now: () => Date.now(),
    every: (fn, ms) => { const t = setInterval(fn, ms); t.unref(); return () => clearInterval(t) },
    notify: (e) => getWindow()?.webContents.send('desktop:officeChanged', e),
  })
  office.sweep()
  app.on('will-quit', () => office.closeAll())
  handle('desktop:openOfficeCopy', (name, data) => office.open(name, data))
  handle('desktop:readOfficeCopy', (id) => office.read(id))
  handle('desktop:closeOfficeCopy', (id) => office.close(id))
  handle('desktop:openInEditor', (file, editor, pos) => openInEditor(file, { exists: existsSync, isDir: (f) => { try { return statSync(f).isDirectory() } catch { return false } }, reveal: (f) => shell.showItemInFolder(f), openExternal: (u) => shell.openExternal(u), openPath: (f) => shell.openPath(f), openApp: (a, f) => new Promise((ok) => execFile('/usr/bin/open', ['-a', a, f], (err) => ok(!err))), appDirs: [ '/Applications', path.join(homedir(), 'Applications'), path.join(homedir(), 'Applications/JetBrains Toolbox') ], run: (bin, args) => new Promise((ok) => execFile(bin, args, (err) => ok(!err))), roots: [homedir(), tmpdir()], real: realOf }, editor, pos))
  handle('desktop:openRemoteEditor', async (editor, host, file, pos) => {
    const u = typeof editor === 'string' && typeof host === 'string' && typeof file === 'string' ? remoteEditorUrl(editor, host, file, pos) : null
    if (!u) return false
    try { await shell.openExternal(u); return true } catch { return false }
  })
  handle('desktop:installedEditors', () => installedEditors(existsSync, homedir()))
  handle('desktop:downloadFile', (file) => copyToDownloads(file, { roots: [homedir(), tmpdir()], downloads: app.getPath('downloads'), real: realOf }))
  handle('desktop:readTextFile', (file) => readTextFileCapped(file, { roots: [homedir(), tmpdir()], real: realOf }))
  handle('desktop:revealDelivered', (key, name, data) => delivered.reveal(key, name, data))
  // Native drag out of a Library file (macOS and Windows). The file is staged first; the drag starts from the dragstart event.
  const dragIcons = new Map<string, Electron.NativeImage>()
  handle('desktop:stageDrag', async (key, name, data) => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return false
    await delivered.stage(key, name, data)
    const f = delivered.staged(key)
    if (f) dragIcons.set(String(key), await app.getFileIcon(f, { size: 'normal' }).catch(() => nativeImage.createEmpty()))
    return !!f
  })
  ipcMain.on('desktop:startDrag', (event, key) => {
    const win = getWindow()
    if (!win || event.sender !== win.webContents) return
    const file = delivered.staged(key)
    if (file) event.sender.startDrag({ file, icon: dragIcons.get(String(key)) ?? nativeImage.createEmpty() })
  })
  handle('desktop:openWidgetUrl', (url) => {
    if (!isWidgetUrl(url) || !openExternalSafe(url)) throw new Error('Unsupported URL')
  })
  // Fixed macOS Settings URLs only; opened directly so the OPEN_EXTERNALLY allowlist in window.ts stays narrow.
  handle('desktop:openPrivacyPane', async (pane) => {
    const url = privacyPaneUrl(pane)
    if (!url) throw new Error('Unsupported pane')
    await shell.openExternal(url)
    showPermissionHelper(pane === 'screen' || pane === 'accessibility' || pane === 'files' ? pane : null) // docks under Settings until the grant lands
  })
  // Owner gesture from the app window only (not in POPOUT_CHANNELS); a Bot tab has no app preload (only the sandboxed Google sign-in stub, which exposes nothing), so a page cannot reach it.
  handle('desktop:openInChrome', (url) => openInChrome(url, process.platform, chromeLauncher((u) => shell.openExternal(u))))
  // Tabs as the macOS default web browser (links and .html files from other apps open as a tab). Asked for from Settings only: macOS shows its own confirmation.
  handle('desktop:textReplacements', () => { try { const v = process.platform === 'darwin' ? systemPreferences.getUserDefault('NSUserDictionaryReplacementItems', 'array') : []; return Array.isArray(v) ? v.slice(0, 2000) : [] } catch { return [] } })
  handle('desktop:isDefaultBrowser', () => process.platform === 'darwin' && app.isDefaultProtocolClient('https'))
  handle('desktop:setDefaultBrowser', () => process.platform === 'darwin' && app.setAsDefaultProtocolClient('https') && app.setAsDefaultProtocolClient('http'))
  handle('desktop:openExternal', (url) => {
    if (typeof url !== 'string' || !openExternalSafe(url)) throw new Error('Unsupported URL')
  })

  handle('desktop:webShare', (agentId, url) => webShare(String(agentId), String(url)))
  handle('desktop:webTake', (agentId, url) => webTake(String(agentId), String(url)))
  handle('desktop:webGoogleSignedIn', () => ownerGoogleSignedIn())
  handle('desktop:webPageText', (guestId) => webPageText(Number(guestId)))
  handle('desktop:webPick', (guestId, x, y, commit) => webPick(Number(guestId), Number(x), Number(y), commit === true))
  handle('desktop:webShot', (guestId, x, y, w, h) => webShot(Number(guestId), Number(x), Number(y), Number(w), Number(h)))
  handle('desktop:webStyle', (guestId, mode, selector, property, value) => webStyle(Number(guestId), mode === 'set' ? 'set' : mode === 'revert' ? 'revert' : 'read', selector, property, value))
  handle('desktop:webPickWheel', (guestId, x, y, dx, dy) => webPickWheel(Number(guestId), Number(x), Number(y), Number(dx), Number(dy)))
  handle('desktop:webPageIcon', (guestId) => webPageIcon(Number(guestId)))
  handle('desktop:showMenu', (items, pos) => showNativeMenu(getWindow(), items as NativeItem[], pos as { x: number; y: number } | undefined))
  handle('desktop:openFile', () => deps.openFile())
  handle('desktop:taskList', () => listTasks())
  handle('desktop:taskEnd', (pid) => endTask(Number(pid)))
  handle('desktop:webDev', (guestId, k) => webDev(Number(guestId), (WEB_DEV as readonly unknown[]).includes(k) ? (k as WebDev) : 'source'))
    handle('desktop:webCapture', (guestId, keepDays) => webCapture(Number(guestId), Number(keepDays)))
  handle('desktop:webHoverInfo', (guestId) => webHoverInfo(Number(guestId)))
  handle('desktop:webAppearance', (guestId, mode) => webAppearance(Number(guestId), String(mode)))
  handle('omnibox:suggest', (engine, q) => omniboxSuggest(engine, q))
  handle('omnibox:clipboardText', () => omniboxClipboardText())
  handle('desktop:webZoom', (guestId, op) => webZoom(Number(guestId), String(op)))
  handle('desktop:webNavList', (guestId) => webNavList(Number(guestId)))
  handle('desktop:webGoToIndex', (guestId, i) => webGoToIndex(Number(guestId), Number(i)))
  handle('desktop:webPinned', (guestId, home) => webPinned(Number(guestId), typeof home === 'string' ? home : null))
  handle('desktop:webFavicon', (url, probe) => webFavicon(String(url), probe === true))
  registerChromeOwner(handle, getWindow)
  registerWebProfiles(handle)
  registerPasskeys(handle, getWindow)
  registerBotLoginCopy(handle)
  registerSitePermsIpc(handle)
  handle('desktop:popOut', (item) => { if (!deps.popouts.open(item)) throw new Error('Invalid item') })
  handle('desktop:dock', (item) => { if (!deps.popouts.dock(item)) throw new Error('Invalid item') })
  handle('plugins:refresh', () => deps.syncPlugins())
  handle('shortcuts:getQuick', () => getQuickShortcut())
  handle('shortcuts:setQuick', (accel) => {
    const r = setQuickShortcut(accel, (a) => deps.quick.setShortcut(a))
    return r.ok ? { ok: true, shortcut: r.shortcut } : { ok: false, error: r.error, shortcut: getQuickShortcut() }
  })
  handle('quick:hide', () => deps.quick.hide())
  handle('quick:resize', (h) => deps.quick.resize(h))
  handle('quick:openMain', (agentId) => {
    if (typeof agentId !== 'string' || !agentId) throw new Error('Invalid Bot')
    deps.quick.hide()
    deps.openMain(agentId)
  })
  return { handle }
}
