import '@tabs/protocol/envcompat' // first: later modules read env as they load
import { quitOnSignal } from './signalQuit'
import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, protocol, shell, systemPreferences, type MenuItemConstructorOptions } from 'electron'
import { type MenuTpl } from './menuLogic'
import { buildAppMenu } from './appMenu'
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
import { argvTargets, osHtmlFile, osLinkTarget } from './links'
import { askPairRequest, joinNodes, offerPairAddress, watchAutoPair, watchOffers } from './pairing'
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
import { checkedToken, ensureServer, serverUrl, setPortTakenPrompt, stopSpawnedServer } from './server'
import { installWorkspace } from './workspaceMain'
import { lifecycle, state } from './state'
import { confirmQuitRunning, holdToQuit } from './windowLifecycle'
import { hideWindow } from './windowLifecycleLogic'
import { askPortTaken, showSplashWhenSlow, showStartupFailure } from './startupWindow'
import { createTray } from './tray'
import { applyActivationPolicy } from './activation'
import { installSystemLook } from './systemPrefs'
import { checkForUpdates, startUpdater } from './updater'
import { createWindow, lockDownSession, setAppTheme } from './window'
import { getSavedTheme } from './local-settings'
import { disableDnsPrefetch, installPreviewGuard } from './preview'
import { appOrigins } from './previewGuard'
import { installWebGuard } from './web'
import { installDownloads } from './downloads'
import { confirmQuit, installAuthPrompt, quitState } from './pageDialogs'
import { installHtmlPages } from './htmlPages'
import { effectiveChord, getMenuState, installAppKeys, installMenu, patchMenu, replayChord, setMenuState } from './appKeys'
import { msg, t } from '../shared/i18n'
import { withBookmarks } from './bookmarksMenuLogic'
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
  const keep = argvUserData() || (process.env.TABS_E2E === '1' ? app.getPath('userData') : '')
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
app.setAboutPanelOptions({ applicationName: 'Tabs', applicationVersion: app.getVersion(), version: app.getVersion(), copyright: 'Everything is a tab', credits: 'Everything is a tab', iconPath: join(__dirname, '../../build/icon.png') })

/** Throwaway Electron (Playwright). Must not take the owner's instance lock or boathouse:// handler. */
const e2e = process.env.TABS_E2E === '1'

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
    const r = await fetch(`${serverUrl()}/api/settings`, { headers: { authorization: `Bearer ${await checkedToken()}` } })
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
      const res = await fetch(`${serverUrl()}/api/files/${encodeURIComponent(f.id)}`, { headers: { authorization: `Bearer ${await checkedToken()}` } })
      if (!res.ok) return new Response('Not found', { status: res.status === 404 ? 404 : 502 })
      const { text } = (await res.json()) as { text?: unknown }
      if (typeof text !== 'string') return new Response('Bad file', { status: 502 })
      return new Response(withRtcStub(text) + HEIGHT_SCRIPT, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CANVAS_CSP, 'x-content-type-options': 'nosniff' } })
    } catch { return new Response('Unavailable', { status: 502 }) }
  }
  const c = parseCanvasUrl(url)
  if (!c) return new Response('Not found', { status: 404 })
  try {
    const res = await fetch(`${serverUrl()}/api/canvases/${encodeURIComponent(c.id)}/versions/${c.version}`, {
      headers: { authorization: `Bearer ${await checkedToken()}` },
    })
    if (!res.ok) return new Response('Not found', { status: res.status === 404 ? 404 : 502 })
    const { html, format, js } = (await res.json()) as { html?: unknown; format?: unknown; js?: unknown }
    if (format === 'tsx') {
      if (typeof js !== 'string') return new Response('Bad canvas', { status: 502 })
      return new Response(withRtcStub(tsxShell(js)) + HEIGHT_SCRIPT, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': TSX_CSP, 'x-content-type-options': 'nosniff' } })
    }
    if (typeof html !== 'string') return new Response('Bad canvas', { status: 502 })
    // A Bot's html page reaches nothing (no CDN scripts either: a script address can carry data out), like its thumbnail and PDF.
    return new Response(withRtcStub(html) + HEIGHT_SCRIPT, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SNIPPET_CSP, 'x-content-type-options': 'nosniff' },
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
    // While recording, ask first; "Stop and close" hides only once the microphone is off.
    void meetingsSlot.onClose().then((keep) => { if (!keep && !win.isDestroyed()) hideWindow(win) }) // stay alive in the tray; a full screen window leaves full screen first (an empty Space otherwise)
  })
  // An editor's beforeunload must not veto a real quit; its keepalive draft save runs during unload while the server is still up.
  win.webContents.on('will-prevent-unload', (e) => { if (lifecycle.isQuitting) e.preventDefault() })
  win.on('closed', () => { mainWindow = null })
  win.on('enter-full-screen', () => setMenuState({ fullscreen: true }))
  win.on('leave-full-screen', () => setMenuState({ fullscreen: false }))
  win.on('focus', dismissAll)
  return win
}

/** Brings the main window back. `steal` is for a request from another app (a link, a second launch, a notification, the tray); a Dock click is already an activation and needs none. */
function showFront(steal: boolean) {
  if (!mainWindow) return void open()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  if (steal && process.platform === 'darwin') app.focus({ steal: true }) // come to front from another app
  mainWindow.focus()
}
function showMain() { showFront(true) }

function quit() {
  lifecycle.isQuitting = true
  app.quit()
}

/** Navigate requests that arrived before the app or the renderer was ready (cold start from a phone-notification link, or with several files). */
const pendingNav: string[] = []
function sendNav(view: string) {
  const wc = mainWindow?.webContents
  if (!wc) return void pendingNav.push(view)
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
  if (!app.isReady()) return void pendingNav.push(view)
  showMain()
  sendNav(view)
}

/** A boathouse://pair link that arrived before the app was ready. */
let pendingPair: { url: string; code: string } | null = null
/** The link's code is never used: the user reads the host here, then types the code in Settings > Serving (its address is filled in), where pairWithHome asks for the final confirmation. */
async function handlePairLink(p: { url: string; code: string }) {
  if (!app.isReady()) return void (pendingPair = p)
  showMain()
  const host = new URL(p.url).host
  const ask = { type: 'question' as const, message: `Pair this computer with ${host}?`, detail: `${p.url}\n\nOnly continue if you opened this link from your own Tabs pairing screen. Next, type the code shown there. The address is filled in for you.`, buttons: ['Open Serving', 'Cancel'], defaultId: 1, cancelId: 1 }
  if ((await (mainWindow ? dialog.showMessageBox(mainWindow, ask) : dialog.showMessageBox(ask))).response === 0) { offerPairAddress(p.url); navigate('settings:backends') }
}

// boathouse://join?v=1&n=… clicked anywhere (pnpm pair and Add a computer print one): joinNodes asks first, then offers to switch.
let pendingJoin: string | null = null
async function handleJoinLink(link: string) {
  if (!app.isReady()) return void (pendingJoin = link)
  showMain()
  const r = await joinNodes(link)
  const failed = r.results?.filter((x) => x.error) ?? []
  if (r.error === 'Cancelled' || (r.ok && !failed.length)) return
  const detail = r.error ?? failed.map((x) => `${x.name}: ${x.error ?? 'failed'}`).join('\n')
  const msg = { type: 'warning' as const, message: failed.length && failed.every((x) => x.ok) ? t('Paired as before: the code changed nothing') : 'Could not join from that link', detail }
  await (mainWindow ? dialog.showMessageBox(mainWindow, msg) : dialog.showMessageBox(msg))
}

/** A link the OS handed us: open-url on macOS, the command line elsewhere. */
function handleLink(url: string): void {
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
}

function openArgs(argv: readonly string[]): void {
  const { links, files } = argvTargets(argv)
  links.forEach(handleLink)
  for (const f of files) navigate(`htmlfile:${f}`)
}

disableDnsPrefetch() // before ready: see previewGuard.ts BLINK_SETTINGS
if (!e2e && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => { showMain(); if (process.platform !== 'darwin') openArgs(argv.slice(1)) }) // never fires in e2e: no lock is taken
  if (process.platform !== 'darwin') openArgs(process.argv.slice(1)) // cold start
  app.on('open-url', (e, url) => { e.preventDefault(); handleLink(url) })
  // A local .html file opened with Tabs (Finder, or a browser choice): a page tab.
  app.on('open-file', (e, file) => { const f = osHtmlFile(file); if (!f) return; e.preventDefault(); navigate(`htmlfile:${f}`) })
  if (!e2e) for (const scheme of ['boathouse', 'grokbot-clone']) app.setAsDefaultProtocolClient(scheme)

  installCrashReporting()
  void app.whenReady().then(() => {
    applyActivationPolicy(app, process.env, process.platform)
    setAppTheme(getSavedTheme()) // before the first window: a Light theme on a dark Mac opens light (NM-019)
    lockDownSession()
    installPreviewGuard(() => appOrigins(serverUrl()))
    installWebGuard(() => [serverUrl()])
    installAppKeys(() => mainWindow)
    installSystemLook() // NM-003/NM-004: system colours and accent to every window
    if (!e2e) installOnFirstLaunch(realDeps({ packaged: app.isPackaged, resources: process.resourcesPath, repoRoot: repoRoot() }), dataFile('cli-command-offered'))
    if (process.platform === 'darwin') app.dock?.setIcon(join(__dirname, '../../build/icon.png')) // dev runs as stock Electron; a packager should use build/icon.icns
    protocol.handle('canvas', (req) => serveCanvas(req.url))
    installWorkspace(() => mainWindow) // before ensureServer: it may need to ask
    setPortTakenPrompt(askPortTaken)
    const ready = ensureServer()
    ready.catch((e) => { console.error('[desktop] server:', e); if (!e2e && !lifecycle.isQuitting) void showStartupFailure(e) })
    if (!e2e) showSplashWhenSlow(ready)
    const ipc = registerIpc(() => mainWindow, ready, { quick, popouts, overlay: () => meetingsSlot.overlay, openMain: (id) => navigate(`chat:${id}`), syncPlugins: () => ready.then(() => syncDesktopPlugins()), openFile: () => void openHtmlFile() })
    snapShot = installSnapShot({ handle: ipc.handle, getWindow: () => mainWindow, showMain: () => showMain() })
    installDownloads({ handle: ipc.handle, getWindow: () => mainWindow })
    installHtmlPages({ handle: ipc.handle, getWindow: () => mainWindow, appUrls: () => appOrigins(serverUrl()) }) // HTML files as web pages (htmlPages.ts)
    startBotRelay({ handle: ipc.handle, getWindow: () => mainWindow, ready })
    desktopPlugins.add(meetingsMainPlugin({ handle: ipc.handle, getWindow: () => mainWindow, showMain: () => showMain(), slot: meetingsSlot }))
    desktopPlugins.add(codingMainPlugin({ handle: ipc.handle }))
    installAppleSpeech({ handle: ipc.handle })
    desktopPlugins.add(dictationMainPlugin({ handle: ipc.handle }))
    desktopPlugins.add(commandsMainPlugin({ handle: ipc.handle, getWindow: () => mainWindow }))
    desktopPlugins.add(talkMainPlugin({ handle: ipc.handle, getWindow: () => mainWindow }))
    desktopPlugins.setEnabled('meetings', true)
    desktopPlugins.setEnabled('coding', true)
    void ready.then(() => syncDesktopPlugins())
    if (process.platform === 'darwin') { try { systemPreferences.setUserDefault('NSWindowAllowsAutomaticTabbing', 'boolean', false as never) } catch { /* spike NM-016: the write is unverified, the Window menu's Show Tab Bar cannot be read from main */ } }
    const win = open()
    pendingNav.splice(0).forEach(sendNav)
    if (pendingPair) (void handlePairLink(pendingPair), (pendingPair = null))
    if (pendingJoin) (void handleJoinLink(pendingJoin), (pendingJoin = null))
    createTray(showMain, quit)
    // The menu bar (appMenu.ts): one explicit template; chord items replay their key into the window, the rest send the same IPC the old appends did. Bookmarks and rebinds rebuild it (appKeys.ts).
    const bm = (act: string) => navigate(`bookmarks:${act}`)
    const web = (d: string) => mainWindow?.webContents.send('web:nav', d)
    const quitItem: MenuItemConstructorOptions = process.platform === 'darwin'
      ? holdToQuit({ label: msg('Quit Tabs'), accelerator: 'Command+Q' }, { enabled: () => state.warnBeforeQuit && !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !quitState.signal, hint: () => mainWindow?.webContents.send('desktop:quitHint'), quit: () => app.quit(), mode: () => state.quitMode })
      : { role: 'quit' }
    installMenu(buildAppMenu({
      mac: process.platform === 'darwin', packaged: app.isPackaged, quit: quitItem, flags: state,
      state: getMenuState, chord: (id) => { showMain(); replayChord(mainWindow, effectiveChord(id)) }, key: (c) => { showMain(); replayChord(mainWindow, c) },
      nav: navigate, web, bookmark: bm, openFile: () => void openHtmlFile(),
      // Check for Updates… (Tabs menu and Help menu): start a check and open the Update dialog the rail's Update tile used to open (Tabs, the coding CLIs, the remote servers).
      updatesFromMenu: () => { void checkForUpdates().catch(() => {}); navigate('update:open') }, updatesNow: () => { void checkForUpdates().catch(() => {}); navigate('update:open') },
      revealLogs: () => shell.showItemInFolder(logsDir()), reportIssue: () => void shell.openExternal('https://github.com/natejly/tabs/issues/new'), openHelp: () => void shell.openExternal('https://github.com/natejly/tabs#readme'),
      toggleSpell: () => { const s = mainWindow?.webContents.session; if (s) s.spellCheckerEnabled = !s.spellCheckerEnabled }, emoji: () => app.showEmojiPanel(),
      devReload: () => mainWindow?.webContents.reload(), devTools: () => mainWindow?.webContents.toggleDevTools(),
    }) as MenuTpl[], app.isPackaged)
    ipcMain.on('bookmarks:menu', (e, items: unknown, bar: unknown) => {
      if (e.sender !== mainWindow?.webContents || !Array.isArray(items) || items.length > 20_000) return
      patchMenu((m) => withBookmarks(m, items as Parameters<typeof withBookmarks>[1], bar === true, bm))
    })
    globalShortcut.register('CommandOrControl+Alt+Shift+.', () => void stopAll().catch(() => {}))
    const q = quick.start()
    if (!q.ok) console.error('[desktop] quick-entry shortcut:', q.error)
    const sn = snapShot?.start()
    if (sn && !sn.ok) console.error('[desktop] SnapShots shortcut:', sn.error)
    const shots = process.env.TABS_SCREENSHOT
    // Screenshot runs must not supersede the owner's running daemon.
    if (!shots && !(process.env.TABS_NO_DAEMON && !app.isPackaged)) void ready.then(startDaemon).catch((e) => console.error('[desktop] daemon:', e))
    void ready
      .then(() => {
        taps.pairrequest.add((r) => void askPairRequest(r))
        watchOffers()
        watchAutoPair()
        taps.codenote.add((raw) => { const n = validCodeNote(raw); if (n) notifyCode(n, () => mainWindow, navigate) })
        startEvents((entry) => notifyEntry(entry, () => mainWindow, navigate), dismissHandled)
        startHaltedPoll()
        startKeepAwake()
      })
      .catch(() => {})
    if (shots) {
      void runScreenshots(win, ready, shots, quick)
        .catch((e) => console.error('[desktop] screenshot:', e))
        .finally(() => { if (process.env.TABS_SCREENSHOT_QUIT === '1') quit() })
    }
    app.on('activate', () => showFront(false))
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
