import { BrowserWindow, nativeTheme, session, shell } from 'electron'
import { join } from 'node:path'
import { parseCanvasUrl } from './canvas'
import { pageCsp } from './remote'
import { remoteServer } from './server'

const OPEN_EXTERNALLY = new Set(['http:', 'https:', 'mailto:'])

export function openExternalSafe(raw: string): boolean {
  try {
    if (!OPEN_EXTERNALLY.has(new URL(raw).protocol)) return false
  } catch {
    return false
  }
  void shell.openExternal(raw)
  return true
}

export function lockDownSession(): void {
  const s = session.defaultSession
  const allow = (p: string, d?: { mediaTypes?: string[]; mediaType?: string }) =>
    p === 'clipboard-sanitized-write' || (p === 'media' && !!d && (d.mediaTypes ? d.mediaTypes.includes('audio') && !d.mediaTypes.includes('video') : d.mediaType === 'audio'))
  s.setPermissionRequestHandler((_wc, permission, cb, details) => cb(allow(permission, details as never)))
  s.setPermissionCheckHandler((_wc, permission, _origin, details) => allow(permission, details as never))
  // CSP comes from here (not a <meta>) so connect-src can include the configured remote origin.
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const csp = pageCsp(remoteServer()?.url, devUrl)
  const devOrigin = devUrl ? new URL(devUrl).origin : ''
  // The window's CSP lives here; a second listener on defaultSession would replace this one.
  s.webRequest.onHeadersReceived((d, cb) => {
    const own = d.resourceType === 'mainFrame' && (devUrl ? new URL(d.url).origin === devOrigin : d.url.startsWith('file://'))
    cb(own ? { responseHeaders: { ...d.responseHeaders, 'Content-Security-Policy': [csp] } } : {})
  })
}

/** Matches --bg in styles.css. */
const windowBg = () => (nativeTheme.shouldUseDarkColors ? '#0e0f11' : '#ffffff')

export function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 480,
    backgroundColor: windowBg(),
    show: false,
    icon: join(__dirname, '../../build/icon.png'),
    ...(process.platform === 'darwin' && { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 14 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !process.env.GROKBOT_SCREENSHOT,
    },
  })
  const sync = () => win.setBackgroundColor(windowBg())
  nativeTheme.on('updated', sync)
  win.on('closed', () => nativeTheme.off('updated', sync))
  win.once('ready-to-show', () => win.show())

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
    if (!e.isMainFrame && !parseCanvasUrl(e.url) && e.url !== 'about:srcdoc' && e.url !== 'about:blank') e.preventDefault()
  })
  win.webContents.on('will-navigate', (e, url) => {
    let origin = ''
    try {
      origin = url.startsWith('file://') ? 'file://' : new URL(url).origin
    } catch { /* unparsable: treat as off-origin */ }
    if (origin !== appOrigin) {
      e.preventDefault()
      openExternalSafe(url)
    }
  })

  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}
