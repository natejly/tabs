import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, protocol } from 'electron'
import { CANVAS_CSP, parseCanvasUrl } from './canvas'
import { stopAll } from './control'
import { startDaemon, stopDaemon, stopHeartbeat } from './daemon'
import { startEvents, startHaltedPoll } from './events'
import { registerIpc } from './ipc'
import { notifyEntry } from './notify'
import { createOverlay } from './overlay'
import { createQuickEntry } from './quick-entry'
import { runScreenshots } from './screenshot'
import { ensureServer, serverToken, serverUrl, stopSpawnedServer } from './server'
import { lifecycle } from './state'
import { createTray } from './tray'
import { startUpdater } from './updater'
import { createWindow, lockDownSession } from './window'

let mainWindow: BrowserWindow | null = null
let recordingGuard: { onClose: () => Promise<boolean> } | null = null
const quick = createQuickEntry()
const overlay = createOverlay({ getMain: () => mainWindow, showMain: () => showMain() })

protocol.registerSchemesAsPrivileged([{ scheme: 'canvas', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

async function serveCanvas(url: string): Promise<Response> {
  const c = parseCanvasUrl(url)
  if (!c) return new Response('Not found', { status: 404 })
  try {
    const res = await fetch(`${serverUrl()}/api/canvases/${c.id}/versions/${c.version}`, {
      headers: { authorization: `Bearer ${serverToken()}` },
    })
    if (!res.ok) return new Response('Not found', { status: res.status === 404 ? 404 : 502 })
    const { html } = (await res.json()) as { html?: unknown }
    if (typeof html !== 'string') return new Response('Bad canvas', { status: 502 })
    return new Response(html, {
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
    if (!win.webContents.isDestroyed()) win.webContents.send('desktop:windowHidden') // a /talk call must release the mic
    // While recording, ask first; "Stop and close" stops capture, then hides as usual.
    void (recordingGuard?.onClose() ?? Promise.resolve(false)).then((keep) => { if (!keep) win.hide() }) // stay alive in the tray
  })
  win.on('closed', () => { mainWindow = null })
  return win
}

function showMain() {
  if (!mainWindow) return void open()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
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
function navigate(view: string) {
  if (!app.isReady()) return void (pendingNav = view)
  showMain()
  sendNav(view)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showMain)
  app.on('open-url', (e, url) => { e.preventDefault(); if (url.startsWith('grokbot-clone://inbox')) navigate(`inbox${url.slice('grokbot-clone://inbox'.length)}`); else showMain() }) // grokbot-clone:// focuses; grokbot-clone://inbox/<id> opens the Agent inbox
  app.setAsDefaultProtocolClient('grokbot-clone')

  void app.whenReady().then(() => {
    lockDownSession()
    if (process.platform === 'darwin') app.dock?.setIcon(join(__dirname, '../../build/icon.png')) // dev runs as stock Electron; a packager should use build/icon.icns
    protocol.handle('canvas', (req) => serveCanvas(req.url))
    const ready = ensureServer()
    ready.catch((e) => console.error('[desktop] server:', e))
    recordingGuard = registerIpc(() => mainWindow, ready, { quick, overlay, openMain: (id) => navigate(`chat:${id}`) })
    const win = open()
    if (pendingNav) (sendNav(pendingNav), (pendingNav = null))
    createTray(showMain, quit)
    globalShortcut.register('CommandOrControl+Alt+Shift+.', () => void stopAll())
    const q = quick.start()
    if (!q.ok) console.error('[desktop] quick-entry shortcut:', q.error)
    const o = overlay.start()
    if (!o.ok) console.error('[desktop] overlay shortcuts:', o.errors.join('; '))
    const shots = process.env.GROKBOT_SCREENSHOT
    // Screenshot runs must not supersede the owner's running daemon.
    if (!shots && !(process.env.GROKBOT_NO_DAEMON && !app.isPackaged)) void ready.then(startDaemon).catch((e) => console.error('[desktop] daemon:', e))
    void ready
      .then(() => {
        startEvents((entry) => notifyEntry(entry, () => mainWindow, navigate))
        startHaltedPoll()
      })
      .catch(() => {})
    if (shots) {
      void runScreenshots(win, ready, shots, quick)
        .catch((e) => console.error('[desktop] screenshot:', e))
        .finally(() => { if (process.env.GROKBOT_SCREENSHOT_QUIT === '1') quit() })
    }
    app.on('activate', showMain)
    startUpdater()
  })

  app.on('window-all-closed', () => { /* tray keeps the app alive; only Quit quits */ })
  app.on('before-quit', () => {
    lifecycle.isQuitting = true
    quick.release()
    overlay.release()
    globalShortcut.unregisterAll()
    stopHeartbeat()
    stopDaemon()
    stopSpawnedServer()
  })
}
