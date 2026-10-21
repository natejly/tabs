import { BrowserWindow, session, shell } from 'electron'
import { join } from 'node:path'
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
  const allow = (p: string) => p === 'clipboard-sanitized-write'
  s.setPermissionRequestHandler((_wc, permission, cb) => cb(allow(permission)))
  s.setPermissionCheckHandler((_wc, permission) => allow(permission))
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

export function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 480,
    backgroundColor: '#0a0a0a',
    show: false,
    ...(process.platform === 'darwin' && { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 14 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !process.env.GROKBOT_SCREENSHOT,
    },
  })
  win.once('ready-to-show', () => win.show())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const appOrigin = devUrl ? new URL(devUrl).origin : 'file://'
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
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
