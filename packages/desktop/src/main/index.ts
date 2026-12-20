import { quitOnSignal } from './signalQuit'
import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, MenuItem, protocol, shell, type MenuItemConstructorOptions } from 'electron'
import { appendToMenu, moveCloseAccelerator, type MenuTpl } from './menuLogic'
import { menuTpl } from './menuTpl'
import { CANVAS_CSP, HEIGHT_SCRIPT, isKitUrl, parseCanvasUrl, parseFileUrl, parseSnippetUrl, SNIPPET_CSP, snippetHtml, TSX_CSP, tsxShell, withRtcStub } from './canvas'
import { stopAll } from './control'
import { installCrashReporting } from './crashes'
import { startDaemon, stopDaemon, stopHeartbeat } from './daemon'
import { startKeepAwake } from './keepAwake'
import { startEvents, startHaltedPoll, taps } from './events'
import { registerIpc } from './ipc'
import { clearBounces, dismissAll, dismissHandled, notifyCode, notifyEntry } from './notify'
import { meetingsMainPlugin } from './meetings'
import type { Overlay } from './overlay'
import { parseChatLink, parseCodeLink, parsePairLink } from './remote'
import { installOnFirstLaunch, realDeps } from './cliCommand'
import { osHtmlFile, osLinkTarget } from './links'
import { joinNodes } from './pairing'
import { clickTarget, validCodeNote } from './logic'
import { installSnapShot } from './snapShot'
import { createQuickEntry } from './quick-entry'
import { createPopOuts } from './popout'
import { codingMainPlugin } from './codingPlugin'
import { commandsMainPlugin } from './commandsPlugin'
import { dictationMainPlugin } from './dictationPlugin'
import { installAppleSpeech } from './appleSpeechHost'
import { talkMainPlugin } from './talkPlugin'
import { desktopPlugins, enabledDesktopIds } from '../renderer/src/lib/pluginHost'
import { runScreenshots } from './screenshot'
import { dataFile, logsDir, repoRoot } from './paths'
import { ensureServer, serverToken, serverUrl, stopSpawnedServer } from './server'
import { installWorkspace } from './workspaceMain'
import { lifecycle, state } from './state'
import { confirmQuitRunning, holdToQuit } from './windowLifecycle'
import { showSplashWhenSlow, showStartupFailure } from './startupWindow'
import { createTray } from './tray'
import { applyActivationPolicy } from './activation'
import { checkForUpdatesNow, checkFromMenu, startUpdater } from './updater'
import { createWindow, lockDownSession } from './window'
import { disableDnsPrefetch, installPreviewGuard } from './preview'
import { appOrigins } from './previewGuard'
import { installWebGuard } from './web'
import { installDownloads } from './downloads'
import { confirmQuit, installAuthPrompt, quitState } from './pageDialogs'
import { installHtmlPages } from './htmlPages'
import { installAppKeys, installMenu, patchMenu } from './appKeys'
import { msg, t } from '../shared/i18n'
import { BAR_ITEM, bookmarksSubmenu, withBookmarks } from './bookmarksMenuLogic'
import { startBotRelay } from './botRelay'

/** `--user-data-dir` from argv. Chromium applies it before JS; `setName` then rewrites userData onto the owner's Boathouse folder. */
function argvUserData(): string | undefined {
  for (const a of process.argv) if (a.startsWith('--user-data-dir=')) return a.slice('--user-data-dir='.length)
  const i = process.argv.indexOf('--user-data-dir')
  const v = i >= 0 ? process.argv[i + 1] : undefined
  return v && !v.startsWith('-') ? v : undefined
}

/** Dev userData followed the package name. Keep that folder when it already has files and Boathouse's does not. */
function pinUserData(): void {
  // e2e: keep the dir Chromium already selected (a throwaway --user-data-dir) so we never share the owner's lock.
  const keep = argvUserData() || (process.env.BOATHOUSE_E2E === '1' ? app.getPath('userData') : '')
  // The app is "Tabs" to the owner, but this internal name stays "Boathouse": Electron derives userData (cookies, web logins, partitions, window state), logs, crash dumps and the
  // Chromium "Safe Storage" Keychain item from it. Renaming it would silently orphan all of that. Menu and About labels are set to Tabs explicitly below.
  app.setName('Boathouse')
  if (keep) { app.setPath('userData', keep); return }
  const base = app.getPath('appData')
  const next = join(base, 'Boathouse')
  app.setPath('userData', next) // pinned outright, not left to the name: ~/Library/Application Support/Boathouse
  const occupied = (p: string) => { try { return existsSync(p) && readdirSync(p).some((n) => n !== '.DS_Store') } catch { return false } }
  if (occupied(next)) return
  for (const n of ['@grokbot/desktop', 'grokbot']) {
    const prev = join(base, n)
    if (occupied(prev)) { app.setPath('userData', prev); return }
  }
}
pinUserData()
app.setAboutPanelOptions({ applicationName: 'Tabs', credits: 'Everything is a tab' })

/** Throwaway Electron (Playwright). Must not take the owner's instance lock or boathouse:// handler. */
const e2e = process.env.BOATHOUSE_E2E === '1'

// Smoke and e2e set this so the window never becomes the key window.
applyActivationPolicy(app, process.env, process.platform)
// Re-assert after ready and whenever a window appears (overlay/quick-entry/helpers): anything that transforms the process to a UIElement drops the menu bar name and Cmd+Tab entry.
app.on('browser-window-created', () => setTimeout(() => applyActivationPolicy(app, process.env, process.platform), 0)) // deferred: the transform happens after the window is created

let mainWindow: BrowserWindow | null = null
const quick = createQuickEntry()
let snapShot: ReturnType<typeof installSnapShot> | null = null
const popouts = createPopOuts({ onDock: (item) => dock(item) })
const meetingsSlot: { overlay: Overlay | null; onClose: () => Promise<boolean> } = { overlay: null, onClose: async () => false }

async function syncDesktopPlugins() {
  try {
    const r = await fetch(`${serverUrl()}/api/settings`, { headers: { authorization: `Bearer ${serverToken()}` } })
    if (!r.ok) return
    const s = (await r.json()) as { disabledPlugins?: string[] }
    desktopPlugins.sync(enabledDesktopIds(desktopPlugins.ids(), s.disabledPlugins ?? []))
  } catch (e) { console.error('[desktop] plugins:', e) }
}

protocol.registerSchemesAsPrivileged([{ scheme: 'canvas', privileges: { standard: true, secure: true, supportFetchAPI: true } }, { scheme: 'tabspage', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }, { scheme: 'tabsdl', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]) // tabsdl: the download viewer (main/downloads.ts), served only in its own partition

async function serveCanvas(url: string): Promise<Response> {
  if (isKitUrl(url)) {
    try { return new Response(await readFile(join(app.getAppPath(), 'out/canvas-kit/runtime.js')), { headers: { 'content-type': 'text/javascript; charset=utf-8', 'x-content-type-options': 'nosniff' } }) } catch { return new Response('Kit not built', { status: 404 }) }
  }
  const snip = parseSnippetUrl(url)
  if (snip) {
    const html = snippetHtml(snip)
    return html === undefined ? new Response('Not found', { status: 404 }) : new Response(withRtcStub(html) + HEIGHT_SCRIPT, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SNIPPET_CSP, 'x-content-type-options': 'nosniff' } })
  }
  const f = parseFileUrl(url)
  if (f) {
    try {
      // ponytail: the version in the URL only busts the cache; the current text is served.
      const res = await fetch(`${serverUrl()}/api/files/${f.id}`, { headers: { authorization: `Bearer ${serverToken()}` } })
      if (!res.ok) return new Response('Not found', { status: res.status === 404 ? 404 : 502 })
      const { text } = (await res.json()) as { text?: unknown }
      if (typeof text !== 'string') return new Response('Bad file', { status: 502 })
      return new Response(withRtcStub(text) + HEIGHT_SCRIPT, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CANVAS_CSP, 'x-content-type-options': 'nosniff' } })
    } catch { return new Response('Unavailable', { status: 502 }) }
  }
  const c = parseCanvasUrl(url)
  if (!c) return new Response('Not found', { status: 404 })
  try {
    const res = await fetch(`${serverUrl()}/api/canvases/${c.id}/versions/${c.version}`, {
      headers: { authorization: `Bearer ${serverToken()}` },
    })
    if (!res.ok) return new Response('Not found', { status: res.status === 404 ? 404 : 502 })
    const { html, format, js } = (await res.json()) as { html?: unknown; format?: unknown; js?: unknown }
    if (format === 'tsx') {
      if (typeof js !== 'string') return new Response('Bad canvas', { status: 502 })
      return new Response(withRtcStub(tsxShell(js)) + HEIGHT_SCRIPT, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': TSX_CSP, 'x-content-type-options': 'nosniff' } })
    }
    if (typeof html !== 'string') return new Response('Bad canvas', { status: 502 })
    return new Response(withRtcStub(html) + HEIGHT_SCRIPT, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CANVAS_CSP, 'x-content-type-options': 'nosniff' },
    })
  } catch {
    return new Response('Unavailable', { status: 502 })
  }
}

function open(): BrowserWindow {
  const win = createWindow()
  mainWindow = win
  win.on('close', (e) => {
    if (lifecycle.isQuitting) return
    e.preventDefault()
    if (!win.webContents.isDestroyed()) win.webContents.send('desktop:windowHidden') // anything holding the mic must let go
    // While recording, ask first; "Stop and close" stops capture, then hides as usual.
    void meetingsSlot.onClose().then((keep) => { if (!keep) win.hide() }) // stay alive in the tray
  })
  // An editor's beforeunload must not veto a real quit; its keepalive draft save runs during unload while the server is still up.
  win.webContents.on('will-prevent-unload', (e) => { if (lifecycle.isQuitting) e.preventDefault() })
  win.on('closed', () => { mainWindow = null })
  win.on('focus', dismissAll)
  return win
}

function showMain() {
  if (!mainWindow) return void open()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  if (process.platform === 'darwin') app.focus({ steal: true }) // come to front from another app
  mainWindow.focus()
}

function quit() {
  lifecycle.isQuitting = true
  app.quit()
}

/** A navigate request that arrived before the app or the renderer was ready (cold start from a phone-notification link). */
let pendingNav: string | null = null
function sendNav(view: string) {
  const wc = mainWindow?.webContents
  if (!wc) return void (pendingNav = view)
  if (wc.isLoading()) return void wc.once('did-finish-load', () => setTimeout(() => wc.send('desktop:navigate', view), 1500)) // let React subscribe
  wc.send('desktop:navigate', view)
}
/** Re-dock: shows the main window and asks it to open the item in its viewer. */
function dock(item: unknown) {
  showMain()
  const wc = mainWindow?.webContents
  if (!wc) return
  if (wc.isLoading()) return void wc.once('did-finish-load', () => setTimeout(() => wc.send('desktop:dock', item), 1500)) // let React subscribe
  wc.send('desktop:dock', item)
}
/** File > Open File…: an HTML file from disk opens as a page tab (the same path as opening one with Tabs from Finder; Browser tabs refuse file: addresses on purpose). */
async function openHtmlFile(): Promise<void> {
  const o = { title: t('Open file'), properties: ['openFile' as const], filters: [{ name: t('HTML pages'), extensions: ['html', 'htm'] }] }
  const r = await (mainWindow ? dialog.showOpenDialog(mainWindow, o) : dialog.showOpenDialog(o))
  const f = r.canceled ? null : osHtmlFile(r.filePaths[0] ?? '')
  if (f) navigate(`htmlfile:${f}`)
}
function navigate(view: string) {
  if (!app.isReady()) return void (pendingNav = view)
  showMain()
  sendNav(view)
}

/** A boathouse://pair link that arrived before the app was ready. */
let pendingPair: { url: string; code: string } | null = null
/** The link's code is never used: the user reads the host here, then types the code in Settings > Devices, where pairWithHome asks for the final confirmation. */
async function handlePairLink(p: { url: string; code: string }) {
  if (!app.isReady()) return void (pendingPair = p)
  showMain()
  const host = new URL(p.url).host
  const ask = { type: 'question' as const, message: `Pair this computer with ${host}?`, detail: `${p.url}\n\nOnly continue if you opened this link from your own Tabs pairing screen. Next, enter the home address and the 6-digit code shown there under Settings > Devices.`, buttons: ['Open Devices', 'Cancel'], defaultId: 1, cancelId: 1 }
  if ((await (mainWindow ? dialog.showMessageBox(mainWindow, ask) : dialog.showMessageBox(ask))).response === 0) navigate('settings:connections')
}

// boathouse://join?v=1&n=… clicked anywhere (pnpm pair and Add a computer print one): joinNodes asks first, then offers to switch.
let pendingJoin: string | null = null
async function handleJoinLink(link: string) {
  if (!app.isReady()) return void (pendingJoin = link)
  showMain()
  const r = await joinNodes(link)
  const failed = r.results?.filter((x) => !x.ok) ?? []
  if (r.error === 'Cancelled' || (r.ok && !failed.length)) return
  const detail = r.error ?? failed.map((x) => `${x.name}: ${x.error ?? 'failed'}`).join('\n')
  const msg = { type: 'warning' as const, message: 'Could not join from that link', detail }
  await (mainWindow ? dialog.showMessageBox(mainWindow, msg) : dialog.showMessageBox(msg))
}

disableDnsPrefetch() // before ready: see previewGuard.ts BLINK_SETTINGS
if (!e2e && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  if (!e2e) app.on('second-instance', showMain)
  app.on('open-url', (e, url) => {
    e.preventDefault()
    const p = parsePairLink(url)
    const os = osLinkTarget(url) // http(s) from another app (Tabs as the default browser), a draft link, a sign-in handoff
    const inbox = ['boathouse://inbox', 'grokbot-clone://inbox'].find((s) => url.startsWith(s)) // retired: an old push opens the chat
    if (os) navigate(os)
    else if (p) void handlePairLink(p)
    else if (url.startsWith('boathouse://join?')) void handleJoinLink(url)
    else if (parseChatLink(url)) navigate(clickTarget({ agentId: parseChatLink(url)! }))
    else if (parseCodeLink(url)) navigate(parseCodeLink(url)!) // `tabs .` and `tabs thread start --open`
    else if (url.startsWith('boathouse://connect/')) navigate(`connect:${url.slice('boathouse://connect/'.length)}`)
    else if (inbox) navigate('chat')
    else showMain()
  })
  // A local .html file opened with Tabs (Finder, or a browser choice): a page tab.
  app.on('open-file', (e, file) => { const f = osHtmlFile(file); if (!f) return; e.preventDefault(); navigate(`htmlfile:${f}`) })
  if (!e2e) for (const scheme of ['boathouse', 'grokbot-clone']) app.setAsDefaultProtocolClient(scheme)

  installCrashReporting()
  void app.whenReady().then(() => {
    applyActivationPolicy(app, process.env, process.platform)
    lockDownSession()
    installPreviewGuard(() => appOrigins(serverUrl()))
    installWebGuard(() => [serverUrl()])
    installAppKeys()
    if (!e2e) installOnFirstLaunch(realDeps({ packaged: app.isPackaged, resources: process.resourcesPath, repoRoot: repoRoot() }), dataFile('cli-command-offered'))
    if (process.platform === 'darwin') app.dock?.setIcon(join(__dirname, '../../build/icon.png')) // dev runs as stock Electron; a packager should use build/icon.icns
    protocol.handle('canvas', (req) => serveCanvas(req.url))
    installWorkspace(() => mainWindow) // before ensureServer: it may need to ask
    const ready = ensureServer()
    ready.catch((e) => { console.error('[desktop] server:', e); if (!e2e && !lifecycle.isQuitting) void showStartupFailure(e) })
    if (!e2e) showSplashWhenSlow(ready)
    const ipc = registerIpc(() => mainWindow, ready, { quick, popouts, overlay: () => meetingsSlot.overlay, openMain: (id) => navigate(`chat:${id}`), syncPlugins: () => ready.then(() => syncDesktopPlugins()), openFile: () => void openHtmlFile() })
    snapShot = installSnapShot({ handle: ipc.handle, getWindow: () => mainWindow, showMain: () => showMain() })
    installDownloads({ handle: ipc.handle, getWindow: () => mainWindow })
    installHtmlPages({ handle: ipc.handle, getWindow: () => mainWindow, appUrls: () => appOrigins(serverUrl()) }) // HTML files as web pages (htmlPages.ts)
    startBotRelay({ handle: ipc.handle, getWindow: () => mainWindow, ready })
    desktopPlugins.add(meetingsMainPlugin({ handle: ipc.handle, getWindow: () => mainWindow, showMain: () => showMain(), slot: meetingsSlot }))
    desktopPlugins.add(codingMainPlugin())
    installAppleSpeech({ handle: ipc.handle })
    desktopPlugins.add(dictationMainPlugin({ handle: ipc.handle }))
    desktopPlugins.add(commandsMainPlugin({ handle: ipc.handle, getWindow: () => mainWindow }))
    desktopPlugins.add(talkMainPlugin({ handle: ipc.handle, getWindow: () => mainWindow }))
    desktopPlugins.setEnabled('meetings', true)
    desktopPlugins.setEnabled('coding', true)
    void ready.then(() => syncDesktopPlugins())
    const win = open()
    if (pendingNav) (sendNav(pendingNav), (pendingNav = null))
    if (pendingPair) (void handlePairLink(pendingPair), (pendingPair = null))
    if (pendingJoin) (void handleJoinLink(pendingJoin), (pendingJoin = null))
    createTray(showMain, quit)
    // Dev mode in the View menu. registerAccelerator:false only displays the shortcut; the renderer's keydown (or this click) is the single toggle path.
    const menu = Menu.getApplicationMenu()
    if (menu && appendToMenu(menu.items, 'viewMenu', () => new MenuItem({ type: 'separator' }), () => new MenuItem({ label: msg('Dev mode'), accelerator: 'CmdOrCtrl+Alt+Shift+D', registerAccelerator: false, click: () => navigate('dev:toggle') }))) Menu.setApplicationMenu(menu)
    // View > Toggle Sidebar: hides the rail (the renderer owns the state; the label can't track it).
    if (menu && appendToMenu(menu.items, 'viewMenu', () => new MenuItem({ label: msg('Toggle Sidebar'), accelerator: 'CmdOrCtrl+B', registerAccelerator: false, click: () => navigate('rail:toggle') }))) Menu.setApplicationMenu(menu)
    // History menu (Chrome's): Back, Forward and the full History page (the renderer owns ⌘Y, so the accelerator is display only).
    if (menu) {
      const at = menu.items.findIndex((i) => i.role === 'window')
      menu.insert(at < 0 ? menu.items.length : at, new MenuItem({ label: msg('History'), submenu: [
        { label: msg('Back'), accelerator: 'CmdOrCtrl+[', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'back') },
        { label: msg('Forward'), accelerator: 'CmdOrCtrl+]', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'forward') },
        { type: 'separator' },
        { label: msg('Show Full History'), accelerator: 'CmdOrCtrl+Y', registerAccelerator: false, click: () => navigate('history:open') },
        { label: msg('Downloads'), accelerator: 'CmdOrCtrl+Shift+J', registerAccelerator: false, click: () => navigate('downloads:open') },
      ] }))
      Menu.setApplicationMenu(menu)
    }
    // Bookmarks menu (Chrome's), after History: the renderer sends its bookmarks and the bar state, and the submenu is rebuilt from them. Accelerators are display only (the renderer owns ⌘D, ⌘⇧D, ⌘⇧B, ⌘⌥B).
    const bm = (act: string) => navigate(`bookmarks:${act}`)
    if (menu) {
      const at = menu.items.findIndex((i) => i.role === 'window')
      menu.insert(at < 0 ? menu.items.length : at, new MenuItem({ label: msg('Bookmarks'), submenu: bookmarksSubmenu([], false, bm) as MenuItemConstructorOptions[] }))
      appendToMenu(menu.items, 'viewMenu', () => new MenuItem({ label: BAR_ITEM, type: 'checkbox', checked: false, accelerator: 'CmdOrCtrl+Shift+B', registerAccelerator: false, click: () => bm('bar') }))
      Menu.setApplicationMenu(menu)
    }
    ipcMain.on('bookmarks:menu', (e, items: unknown, bar: unknown) => {
      if (e.sender !== mainWindow?.webContents || !Array.isArray(items) || items.length > 20_000) return
      patchMenu((m) => withBookmarks(m, items as Parameters<typeof withBookmarks>[1], bar === true, bm))
    })
    // Tab menu (Chrome's): acts on the front tab through the strip (BrowserStrip.tsx act); accelerators are display only (the renderer owns the keys).
    if (menu) {
      const tab = (a: string) => () => mainWindow?.webContents.send('web:nav', `tab:${a}`)
      const t = (label: string, a: string, accelerator?: string) => ({ label, click: tab(a), ...(accelerator ? { accelerator, registerAccelerator: false } : {}) })
      const at = menu.items.findIndex((i) => i.label === 'History')
      menu.insert(at < 0 ? menu.items.length : at, new MenuItem({ label: msg('Tab'), submenu: [
        t(msg('New Tab'), 'new', 'CmdOrCtrl+T'), t(msg('New Tab to the Right'), 'new-right'), t(msg('Reopen Closed Tab'), 'reopen', 'CmdOrCtrl+Shift+T'),
        { type: 'separator' }, t(msg('Duplicate Tab'), 'duplicate'), t(msg('Pin Tab'), 'pin'), t(msg('Mute Site'), 'mute'), t(msg('Reload Tab'), 'reload'), t(msg('Hard Reload Tab'), 'hard-reload'),
        { type: 'separator' }, t(msg('Select Next Tab'), 'next', 'CmdOrCtrl+Shift+]'), t(msg('Select Previous Tab'), 'prev', 'CmdOrCtrl+Shift+['), t(msg('Move Tab Left'), 'move-left', 'Ctrl+Shift+PageUp'), t(msg('Move Tab Right'), 'move-right', 'Ctrl+Shift+PageDown'),
        { type: 'separator' }, t(msg('Close Tab'), 'close', 'CmdOrCtrl+W'), t(msg('Close Other Tabs'), 'close-others'), t(msg('Close Tabs to the Right'), 'close-right'),
        { type: 'separator' }, t(msg('Clear Cookies for This Site'), 'clear-cookies'), t(msg('Clear Cache'), 'clear-cache'),
        { type: 'separator' }, { label: msg('Home'), accelerator: 'CmdOrCtrl+Shift+H', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'home') },
      ] }))
      Menu.setApplicationMenu(menu)
    }
    // Chrome's File / View / Help / app-menu items. Page actions go to the front Browser tab over web:nav (WebTab.tsx); accelerators are display only (the renderer or the guest owns the keys).
    const web = (d: string) => () => mainWindow?.webContents.send('web:nav', d)
    const item = (label: string, click: () => void, accelerator?: string) => () => new MenuItem({ label, click, ...(accelerator ? { accelerator, registerAccelerator: false } : {}) })
    const sep = () => new MenuItem({ type: 'separator' })
    if (menu) {
      appendToMenu(menu.items, 'fileMenu', sep, item(msg('New Window'), () => navigate('browser:window'), 'CmdOrCtrl+Alt+N'), item(msg('New Private Window'), () => navigate('browser:private-window'), 'CmdOrCtrl+Alt+Shift+N'), sep, item(msg('Open File…'), () => void openHtmlFile(), 'CmdOrCtrl+Alt+O'), item(msg('Open Location…'), web('open-location')), sep, item(msg('Save Page As…'), web('save-page')), item(msg('Save as PDF…'), web('save-pdf')), item(msg('Print…'), web('print'), 'CmdOrCtrl+P'))
      const full = new MenuItem({ label: msg('Always Show Full URLs'), type: 'checkbox', checked: state.showFullUrls, click: () => navigate('pref:full-urls') })
      appendToMenu(menu.items, 'viewMenu', sep, () => full)
      appendToMenu(menu.items, 'viewMenu', sep, item(msg('Stop'), web('stop')), item(msg('Hard Reload'), web('hard-reload'), 'CmdOrCtrl+Shift+R'),
        () => new MenuItem({ label: msg('Developer'), submenu: [
          { label: msg('View Source'), accelerator: 'CmdOrCtrl+Alt+U', registerAccelerator: false, click: web('source') },
          { label: msg('JavaScript Console'), accelerator: 'CmdOrCtrl+Alt+J', registerAccelerator: false, click: web('console') },
          { label: msg('Inspect Elements'), accelerator: 'CmdOrCtrl+Alt+C', registerAccelerator: false, click: web('inspect-pick') },
        ] }))
      // Zoom is the page's, as Chrome's: Electron's own zoom roles resize the app, so they go and these step the front Browser tab (Chrome's list, per site). The accelerators work from anywhere in the window; with a page focused its own key handler runs first.
      const viewItems = menu.items.find((i) => i.role?.toLowerCase() === 'viewmenu')?.submenu?.items ?? []
      for (const i of viewItems) if (/^(zoomin|zoomout|resetzoom)$/i.test(i.role ?? '')) { i.visible = false; i.enabled = false }
      appendToMenu(menu.items, 'viewMenu', sep, () => new MenuItem({ label: msg('Actual Size'), accelerator: 'CmdOrCtrl+0', click: web('zoom-reset') }), () => new MenuItem({ label: msg('Zoom In'), accelerator: 'CmdOrCtrl+Plus', click: web('zoom-in') }), () => new MenuItem({ label: msg('Zoom Out'), accelerator: 'CmdOrCtrl+-', click: web('zoom-out') }))
      appendToMenu(menu.items, 'help', item('Report an Issue…', () => void shell.openExternal('https://github.com/natejly/tabs/issues/new')))
      const app0 = menu.items[0]?.submenu
      appendToMenu(menu.items, 'window', sep, item('Downloads', () => navigate('downloads:open'), 'CmdOrCtrl+Shift+J'), item('Task Manager', () => navigate('taskmanager:open')))
      appendToMenu(menu.items, 'help', item('Check for Updates…', () => void checkForUpdatesNow(mainWindow)))
      if (process.platform === 'darwin' && app0) {
        const prefs = [new MenuItem({ type: 'separator' }), new MenuItem({ label: msg('Clear Browsing Data…'), accelerator: 'CmdOrCtrl+Shift+Backspace', registerAccelerator: false, click: () => navigate('settings:browser#general.browser-history') }), new MenuItem({ label: msg('Import Bookmarks and Settings…'), click: () => navigate('settings:browser') }), new MenuItem({ label: msg('Warn Before Quitting'), type: 'checkbox', checked: state.warnBeforeQuit, click: () => navigate('pref:warn-quit') })]
        const at2 = app0.items.findIndex((i) => i.role === 'services')
        prefs.forEach((m, n) => app0.insert(Math.max(at2, 1) + n, m))
      }
      if (process.platform === 'darwin' && app0) { const at = app0.items.findIndex((i) => i.role === 'services'); app0.insert(Math.max(at, 1) - 0, new MenuItem({ label: msg('Settings…'), accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: () => navigate('settings') })) }
      // Check for Updates… in the Mac app menu (Help has it on every platform): one native dialog per outcome (updater.ts).
      if (process.platform === 'darwin' && app0) { const at = app0.items.findIndex((i) => i.role === 'about'); app0.insert(Math.max(at + 1, 1), new MenuItem({ label: msg('Check for Updates…'), click: () => void checkFromMenu(mainWindow) })) }
      Menu.setApplicationMenu(menu)
    }
    // Edit > Paste as Text (⌘⇧V): plain-text paste into the focused field (the role acts on whichever window has focus).
    // Edit > Find (Chrome's): the front Browser tab's find bar; accelerators are display only (the tab and the chord table own the keys).
    if (menu && appendToMenu(menu.items, 'editMenu', () => new MenuItem({ label: msg('Find'), submenu: [
      { label: msg('Find…'), accelerator: 'CmdOrCtrl+F', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'find') },
      { label: msg('Find Next'), accelerator: 'CmdOrCtrl+G', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'find-next') },
      { label: msg('Find Previous'), accelerator: 'CmdOrCtrl+Shift+G', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'find-prev') },
      { label: msg('Use Selection for Find'), accelerator: 'CmdOrCtrl+E', registerAccelerator: false, click: () => mainWindow?.webContents.send('web:nav', 'find-sel') },
    ] }))) Menu.setApplicationMenu(menu)
    if (menu && appendToMenu(menu.items, 'editMenu', () => new MenuItem({ label: msg('Paste as Text'), role: 'pasteAndMatchStyle', accelerator: 'CmdOrCtrl+Shift+V' }))) Menu.setApplicationMenu(menu)
    // Help > Reveal logs: where server.log and the desktop log live, for bug reports.
    const help = menu?.items.find((i) => i.role === 'help')?.submenu
    if (menu && help) {
      help.append(new MenuItem({ label: msg('Reveal logs'), click: () => shell.showItemInFolder(logsDir()) }))
      Menu.setApplicationMenu(menu)
    }
    // Cmd+W belongs to the renderer (it closes the open chat thread, never the window): Close Window moves to Cmd+Shift+W. Rebuilt from the live menu so the Dev mode and Reveal logs items above survive.
    const live = Menu.getApplicationMenu()
    if (live) {
      const tpl = (it: MenuItem): MenuItemConstructorOptions => it.role === 'quit' && process.platform === 'darwin'
        ? holdToQuit({ label: it.label.replace(/Boathouse/g, 'Tabs'), accelerator: it.accelerator ?? 'Command+Q', role: 'quit' }, { enabled: () => state.warnBeforeQuit && !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !quitState.signal, hint: () => mainWindow?.webContents.send('desktop:quitHint'), quit: () => app.quit(), mode: () => state.quitMode })
        : menuTpl(it)
      installMenu(moveCloseAccelerator(live.items.map(tpl) as MenuTpl[]))
    }
    globalShortcut.register('CommandOrControl+Alt+Shift+.', () => void stopAll().catch(() => {}))
    const q = quick.start()
    if (!q.ok) console.error('[desktop] quick-entry shortcut:', q.error)
    const sn = snapShot?.start()
    if (sn && !sn.ok) console.error('[desktop] SnapShots shortcut:', sn.error)
    const shots = process.env.BOATHOUSE_SCREENSHOT
    // Screenshot runs must not supersede the owner's running daemon.
    if (!shots && !(process.env.BOATHOUSE_NO_DAEMON && !app.isPackaged)) void ready.then(startDaemon).catch((e) => console.error('[desktop] daemon:', e))
    void ready
      .then(() => {
        taps.codenote.add((raw) => { const n = validCodeNote(raw); if (n) notifyCode(n, () => mainWindow, navigate) })
        startEvents((entry) => notifyEntry(entry, () => mainWindow, navigate), dismissHandled)
        startHaltedPoll()
        startKeepAwake()
      })
      .catch(() => {})
    if (shots) {
      void runScreenshots(win, ready, shots, quick)
        .catch((e) => console.error('[desktop] screenshot:', e))
        .finally(() => { if (process.env.BOATHOUSE_SCREENSHOT_QUIT === '1') quit() })
    }
    app.on('activate', showMain)
    app.on('browser-window-focus', clearBounces)
    startUpdater()
  })

  app.on('window-all-closed', () => { /* tray keeps the app alive; only Quit quits */ })
  let quitTimer: NodeJS.Timeout | undefined
  let quitConfirmed = false
  installAuthPrompt()
  app.on('before-quit', (e) => {
    // Running Bots: ask before quitting (not on a signal or e2e, which must not hang on a dialog).
    if (!quitConfirmed && !quitState.signal && !e2e && state.runs.size > 0) {
      e.preventDefault()
      void confirmQuitRunning(mainWindow, state.runs.size).then((ok) => { if (!ok) return void (lifecycle.isQuitting = false); quitConfirmed = true; app.quit() })
      return
    }
    if (!confirmQuit()) { lifecycle.isQuitting = false; return e.preventDefault() } // downloads running and the owner chose Cancel
    quitState.quitting = true
    lifecycle.isQuitting = true
    // If something cancels the quit, will-quit never fires: undo the flag so the window hides to tray again.
    clearTimeout(quitTimer)
    quitTimer = setTimeout(() => { lifecycle.isQuitting = false; quitState.quitting = false }, 10_000)
    quitTimer.unref()
  })
  // Electron skips before-quit/will-quit on a signal; route SIGTERM/SIGINT through a normal quit so children are stopped.
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { quitState.signal = true; quitOnSignal({ quit: () => app.quit(), exit: (c) => app.exit(c) })(sig) })
  app.on('will-quit', () => {
    clearTimeout(quitTimer)
    desktopPlugins.release()
    quick.release()
    snapShot?.release()
    globalShortcut.unregisterAll()
    stopHeartbeat()
    stopDaemon()
    stopSpawnedServer()
  })
}
