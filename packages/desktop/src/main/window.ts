import { BrowserWindow, nativeTheme, session, shell, type BrowserWindowConstructorOptions } from 'electron'
import { join } from 'node:path'
import { release } from 'node:os'
import { installAppTextMenu } from './webMenu'
import { isOpenableExternally } from './external'
import { parseCanvasUrl, parseFileUrl, parseSnippetUrl } from './canvas'
import type { PermDetails } from './permissions'
import { LOCAL_URL, pageCsp } from './remote'
import { remoteServer, windowMayAsk } from './server'
import { backdropFor, darwinFrame, overlayColors, overlayFrame, vibrancyMaterial } from './frame'
import { mediaAllowed } from './shortcuts'
import { watchGlassAccent } from './accent'
import { reloadOnCrash, savedBounds, trackWindowState } from './windowLifecycle'
import { cleanTheme, themeSourceOf, windowBgOf } from './windowLifecycleLogic'
import { publishChromeMetrics } from './chromeMetrics'
import { reportShown } from './windowShown'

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
  // The windows send the owner's key with each request. When the server is gone and another program has its port, the request fails here, as it does when nothing is there.
  // Not seen here: a request that was under way when the server ended. Chromium sends it again by itself, once, within a few ms.
  s.webRequest.onBeforeRequest({ urls: [`${LOCAL_URL}/*`, `${LOCAL_URL.replace('http', 'ws')}/*`] }, (_d, cb) => void windowMayAsk().then((ok) => cb({ cancel: !ok }), () => cb({ cancel: true })))
}

/** The app theme setting main knows ('system' or a built-in id; a custom theme arrives as its base). Starts from the saved one so the first window already has the right material. */
let appTheme = 'system'
/** Sets the theme: the native chrome (nativeTheme.themeSource) and every window background follow it. Called at launch with the saved theme and by desktop:setTheme. */
export function setAppTheme(t: unknown): string {
  appTheme = cleanTheme(t)
  nativeTheme.themeSource = themeSourceOf(appTheme)
  return appTheme
}
/** The colour a window shows behind its page: the theme's own --bg (never a hard-coded white or black), so a Light theme on a dark Mac opens light. Used by every window main creates (NM-021). */
export const windowBg = (): string => windowBgOf(appTheme, nativeTheme.shouldUseDarkColors)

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
  reportShown(win)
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

/** The app windows' see-through frame on this computer; the renderer keeps .main solid. None under Reduce Transparency (the page then paints opaque). */
export const wantBackdrop = () => backdropFor(process.platform, release(), { reduced: nativeTheme.prefersReducedTransparency, opaque: process.env.BOATHOUSE_OPAQUE_WINDOW === '1' })

/** macOS sidebar vibrancy, for the small windows that use it as their whole material. */
export const wantVibrancy = (platform = process.platform) => platform === 'darwin' && !nativeTheme.prefersReducedTransparency

/** The chrome every app window shares (main, chat/session/tab pop-outs): material, background, traffic lights, icon, preload. Sizes and bounds are the caller's. */
export function baseWindowOptions(): BrowserWindowConstructorOptions {
  const backdrop = wantBackdrop(), vibrant = backdrop === 'vibrancy'
  return {
    backgroundColor: backdrop ? '#00000000' : windowBg(),
    ...(vibrant && { vibrancy: vibrancyMaterial(nativeTheme.shouldUseDarkColors), visualEffectState: (process.env.BOATHOUSE_E2E_VIBRANCY_ACTIVE === '1' ? 'active' : 'followWindow') as 'active' | 'followWindow' }),
    ...(backdrop === 'acrylic' && { backgroundMaterial: 'acrylic' as const }),
    ...(backdrop === 'clear' && { transparent: true }), // fixed when the window is made: a live change only repaints the page
    show: false,
    icon: join(__dirname, '../../build/icon.png'),
    ...darwinFrame(process.platform, release()),
    ...overlayFrame(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: { ...webPreferences(), ...(backdrop && { additionalArguments: ['--boathouse-vibrancy'] }) },
  }
}

/** A document viewer window (doc, canvas, file): the system title bar and the theme background, no material. */
export const viewerWindowOptions = (): BrowserWindowConstructorOptions => ({ backgroundColor: windowBg(), show: false, titleBarStyle: 'default', icon: join(__dirname, '../../build/icon.png'), webPreferences: webPreferences() })

/**
 * Keeps one window's material, background and accessibility flags in step with the OS and the theme (live: Reduce Transparency, Increase Contrast and the theme can change while it is open).
 * `material: false` (viewers) keeps the background only.
 */
export function followLook(win: BrowserWindow, material = true): void {
  const sync = () => {
    if (win.isDestroyed()) return
    const backdrop = material ? wantBackdrop() : null
    if (material) {
      const vibrant = backdrop === 'vibrancy'
      win.setVibrancy(vibrant ? vibrancyMaterial(nativeTheme.shouldUseDarkColors) : null)
      if (process.platform === 'win32') win.setBackgroundMaterial(backdrop === 'acrylic' ? 'acrylic' : 'none')
    }
    win.setBackgroundColor(backdrop ? '#00000000' : windowBg())
    if (process.platform !== 'darwin' && material) win.setTitleBarOverlay(overlayColors(nativeTheme.shouldUseDarkColors))
    if (!win.webContents.isDestroyed()) win.webContents.send('desktop:a11y', { vibrancy: !!backdrop, highContrast: nativeTheme.shouldUseHighContrastColors, square: win.isMaximized() || win.isFullScreen() })
  }
  nativeTheme.on('updated', sync)
  if (process.platform === 'linux') for (const e of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) win.on(e as 'maximize', sync) // a transparent window draws its own corners
  win.on('focus', sync) // backstop: prefersReducedTransparency is not one of nativeTheme's 'updated' triggers
  win.webContents.on('ipc-message', (_e, ch, what: unknown) => {
    if (ch === 'desktop:a11yChanged') sync() // the page's own media-query change events
    // A see-through Linux window gets no system buttons, so the page draws them (components/WindowControls.tsx).
    else if (ch === 'desktop:windowControl' && material) {
      if (what === 'minimize') win.minimize()
      else if (what === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize() }
      else if (what === 'close') win.close()
    }
  })
  win.on('closed', () => nativeTheme.off('updated', sync))
}

export function createWindow(): BrowserWindow {
  const saved = savedBounds()
  const win = new BrowserWindow({
    width: saved?.width ?? 1280,
    height: saved?.height ?? 840,
    ...(saved && { x: saved.x, y: saved.y }),
    minWidth: 760,
    minHeight: 480,
    ...(process.env.BOATHOUSE_E2E === '1' && { enableLargerThanScreen: true }), // the specs' 1600x1000 on CI's small Mac screen: macOS otherwise cuts the height to the screen
    ...baseWindowOptions(),
  })
  if (saved?.maximized) win.maximize()
  trackWindowState(win)
  reloadOnCrash(win)
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false) // Linux/Windows: no File/Edit bar; the app menu (and its accelerators) stays installed
  // themeSource follows the app theme (setAppTheme), so the material follows it too. Also the live path for Reduce Transparency / Increase Contrast.
  followLook(win)
  // The app UI never scales: pinch and Cmd+wheel are for pages (Browser tabs keep their own limits in webZoom.ts).
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
  win.webContents.on('zoom-changed', () => { if (!win.webContents.isDestroyed()) win.webContents.setZoomLevel(0) })
  watchGlassAccent(win)
  win.once('ready-to-show', () => {
    if (process.env.BOATHOUSE_NO_FOCUS) win.showInactive(); else win.show()
    if (saved?.fullScreen && !process.env.BOATHOUSE_NO_FOCUS) win.setFullScreen(true) // the Space it was in when Tabs last quit
    publishChromeMetrics(win)
  })
  win.webContents.on('did-finish-load', () => publishChromeMetrics(win)) // a reload asks again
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
