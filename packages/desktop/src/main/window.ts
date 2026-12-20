import { BrowserWindow, nativeTheme, session, shell } from 'electron'
import { join } from 'node:path'
import { release } from 'node:os'
import { installAppTextMenu } from './webMenu'
import { isOpenableExternally } from './external'
import { parseCanvasUrl, parseFileUrl, parseSnippetUrl } from './canvas'
import type { PermDetails } from './permissions'
import { pageCsp } from './remote'
import { remoteServer } from './server'
import { darwinFrame, overlayColors, overlayFrame, vibrancyMaterial } from './frame'
import { mediaAllowed } from './shortcuts'
import { watchGlassAccent } from './accent'
import { reloadOnCrash, savedBounds, trackWindowState } from './windowLifecycle'

export function openExternalSafe(raw: string): boolean {
  if (!isOpenableExternally(raw)) return false
  void shell.openExternal(raw)
  return true
}

/** webContents ids allowed to use the microphone: the main and quick-entry windows (the file:// origin can't tell them apart). */
const micWindows = new Set<number>()

export function lockDownSession(): void {
  const s = session.defaultSession
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  s.setPermissionRequestHandler((wc, permission, cb, details) => cb(mediaAllowed(permission, wc?.id, details as PermDetails, micWindows, devUrl)))
  // The check handler must allow audio too, or getUserMedia/enumerateDevices fail.
  s.setPermissionCheckHandler((wc, permission, _origin, details) => mediaAllowed(permission, wc?.id, details as PermDetails, micWindows, devUrl))
  // CSP comes from here (not a <meta>) so connect-src can include the configured remote origin.
  const csp = pageCsp(remoteServer()?.url, devUrl)
  const devOrigin = devUrl ? new URL(devUrl).origin : ''
  // The window's CSP lives here; a second listener on defaultSession would replace this one.
  s.webRequest.onHeadersReceived((d, cb) => {
    const own = d.resourceType === 'mainFrame' && (devUrl ? new URL(d.url).origin === devOrigin : d.url.startsWith('file://'))
    cb(own ? { responseHeaders: { ...d.responseHeaders, 'Content-Security-Policy': [csp] } } : {})
  })
}

/** Matches --bg in styles.css. */
const windowBg = () => (nativeTheme.shouldUseDarkColors ? '#101010' : '#ffffff')

export const webPreferences = () => ({
  preload: join(__dirname, '../preload/index.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webviewTag: true, // the Preview view; main/preview.ts rejects every attach that is not loopback and rewrites its preferences
  backgroundThrottling: false, // a hidden window must keep mic capture and call audio running
})

/** Shared by the main, quick-entry and pop-out windows: mic trust (opt out with `mic: false`), popup and navigation locks, renderer load. */
export function secureWindow(win: BrowserWindow, hash = '', mic = true): void {
  const id = win.webContents.id
  if (mic) micWindows.add(id)
  // Canvas/Library html runs in frames of these windows; CSP connect-src doesn't cover WebRTC, so keep ICE off the network.
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  win.on('closed', () => micWindows.delete(id))
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const appOrigin = devUrl ? new URL(devUrl).origin : 'file://'
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Canvas frames can't open popups (sandbox lacks allow-popups), so this only sees the app's own links.
    openExternalSafe(url)
    return { action: 'deny' }
  })
  // Sandboxed canvas iframes may only load canvas://c/<id>/<version>; no sub-frame can go anywhere else.
  win.webContents.on('will-frame-navigate', (e) => {
    // about:srcdoc / about:blank: sandboxed html-document previews (<iframe srcDoc>).
    if (!e.isMainFrame && !parseCanvasUrl(e.url) && !parseFileUrl(e.url) && !parseSnippetUrl(e.url) && e.url !== 'about:srcdoc' && e.url !== 'about:blank') e.preventDefault()
  })
  win.webContents.on('will-navigate', (e, url) => {
    let origin = ''
    try {
      origin = url.startsWith('file://') ? 'file://' : new URL(url).origin
    } catch { /* unparsable: treat as off-origin */ }
    // A file dropped outside any drop zone arrives as file:///that/file: packaged, the app origin is file:// too, so only the app's own document may load.
    let foreign = origin !== appOrigin
    if (!foreign && origin === 'file://') try { foreign = new URL(url).pathname !== new URL(win.webContents.getURL()).pathname } catch { foreign = true }
    if (foreign) {
      e.preventDefault()
      openExternalSafe(url)
    }
  })
  if (devUrl) void win.loadURL(devUrl + hash)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash: hash.replace(/^#/, '') } : undefined)
}

/** macOS sidebar vibrancy behind a transparent page; the renderer keeps .main solid. Off elsewhere and under Reduce Transparency (the page then paints opaque). */
export const wantVibrancy = (platform = process.platform) => platform === 'darwin' && !nativeTheme.prefersReducedTransparency

export function createWindow(): BrowserWindow {
  let vibrant = wantVibrancy() // live: Reduce Transparency can flip while the window is open (syncVibrancy)
  const saved = savedBounds()
  const win = new BrowserWindow({
    width: saved?.width ?? 1280,
    height: saved?.height ?? 840,
    ...(saved && { x: saved.x, y: saved.y }),
    minWidth: 760,
    minHeight: 480,
    backgroundColor: vibrant ? '#00000000' : windowBg(),
    ...(vibrant && { vibrancy: vibrancyMaterial(nativeTheme.shouldUseDarkColors), visualEffectState: (process.env.BOATHOUSE_E2E_VIBRANCY_ACTIVE === '1' ? 'active' : 'followWindow') as 'active' | 'followWindow' }),
    show: false,
    icon: join(__dirname, '../../build/icon.png'),
    ...darwinFrame(process.platform, release()),
    ...overlayFrame(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: { ...webPreferences(), ...(vibrant && { additionalArguments: ['--boathouse-vibrancy'] }) },
  })
  if (saved?.maximized) win.maximize()
  trackWindowState(win)
  reloadOnCrash(win)
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false) // Linux/Windows: no File/Edit bar; the app menu (and its accelerators) stays installed
  // themeSource follows the app theme (ipc setTheme), so the material follows it too. Also the live path for Reduce Transparency / Increase Contrast.
  const sync = () => {
    if (win.isDestroyed()) return
    vibrant = wantVibrancy()
    win.setVibrancy(vibrant ? vibrancyMaterial(nativeTheme.shouldUseDarkColors) : null)
    win.setBackgroundColor(vibrant ? '#00000000' : windowBg())
    if (process.platform !== 'darwin') win.setTitleBarOverlay(overlayColors(nativeTheme.shouldUseDarkColors))
    if (!win.webContents.isDestroyed()) win.webContents.send('desktop:a11y', { vibrancy: vibrant, highContrast: nativeTheme.shouldUseHighContrastColors })
  }
  nativeTheme.on('updated', sync)
  win.on('focus', sync) // backstop: prefersReducedTransparency is not one of nativeTheme's 'updated' triggers
  win.webContents.on('ipc-message', (_e, ch) => { if (ch === 'desktop:a11yChanged') sync() }) // the page's own media-query change events
  watchGlassAccent(win)
  win.on('closed', () => nativeTheme.off('updated', sync))
  win.once('ready-to-show', () => (process.env.BOATHOUSE_NO_FOCUS ? win.showInactive() : win.show()))
  const fs = (on: boolean) => { if (!win.webContents.isDestroyed()) win.webContents.send('desktop:fullscreen', on) }
  win.on('enter-full-screen', () => fs(true))
  win.on('leave-full-screen', () => fs(false))
  win.webContents.on('did-finish-load', () => { if (win.isFullScreen()) fs(true) }) // a reload keeps the window full screen
  // Two-finger swipe (macOS) and the mouse's Back/Forward buttons (Windows, Linux) step the front Browser tab; the renderer decides which one that is.
  const step = (dir: 'back' | 'forward') => { if (!win.webContents.isDestroyed()) win.webContents.send('web:nav', dir) }
  win.on('swipe', (_e, d) => { if (d === 'left') step('back'); else if (d === 'right') step('forward') })
  win.on('app-command', (_e, c) => { if (c === 'browser-backward') step('back'); else if (c === 'browser-forward') step('forward') })
  secureWindow(win)
  installAppTextMenu(win.webContents)
  return win
}
