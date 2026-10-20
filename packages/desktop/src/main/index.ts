import { app, BrowserWindow, globalShortcut } from 'electron'
import { stopAll } from './control'
import { startDaemon, stopHeartbeat } from './daemon'
import { startEvents, startHaltedPoll } from './events'
import { registerIpc } from './ipc'
import { notifyEntry } from './notify'
import { runScreenshots } from './screenshot'
import { ensureServer, stopSpawnedServer } from './server'
import { lifecycle } from './state'
import { createTray } from './tray'
import { createWindow, lockDownSession } from './window'

let mainWindow: BrowserWindow | null = null

function open(): BrowserWindow {
  const win = createWindow()
  mainWindow = win
  win.on('close', (e) => {
    if (lifecycle.isQuitting) return
    e.preventDefault()
    win.hide() // stay alive in the tray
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

function navigate(view: string) {
  showMain()
  mainWindow?.webContents.send('desktop:navigate', view)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showMain)
  app.on('open-url', (e) => { e.preventDefault(); showMain() }) // grokbot-clone:// just focuses
  app.setAsDefaultProtocolClient('grokbot-clone')

  void app.whenReady().then(() => {
    lockDownSession()
    const ready = ensureServer()
    ready.catch((e) => console.error('[desktop] server:', e))
    registerIpc(() => mainWindow, ready)
    const win = open()
    createTray(showMain, quit)
    globalShortcut.register('CommandOrControl+Alt+Shift+.', () => void stopAll())
    const shots = process.env.GROKBOT_SCREENSHOT
    // Screenshot runs must not supersede the owner's running daemon.
    if (!shots) void ready.then(startDaemon).catch((e) => console.error('[desktop] daemon:', e))
    void ready
      .then(() => {
        startEvents((entry) => notifyEntry(entry, () => mainWindow, navigate))
        startHaltedPoll()
      })
      .catch(() => {})
    if (shots) {
      void runScreenshots(win, ready, shots)
        .catch((e) => console.error('[desktop] screenshot:', e))
        .finally(() => { if (process.env.GROKBOT_SCREENSHOT_QUIT === '1') quit() })
    }
    app.on('activate', showMain)
  })

  app.on('window-all-closed', () => { /* tray keeps the app alive; only Quit quits */ })
  app.on('before-quit', () => {
    lifecycle.isQuitting = true
    globalShortcut.unregisterAll()
    stopHeartbeat()
    stopSpawnedServer()
  })
}
