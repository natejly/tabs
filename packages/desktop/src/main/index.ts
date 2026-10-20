import { app, BrowserWindow } from 'electron'
import { startDaemon, stopHeartbeat } from './daemon'
import { registerIpc } from './ipc'
import { ensureServer, stopSpawnedServer } from './server'
import { createWindow, lockDownSession } from './window'

let mainWindow: BrowserWindow | null = null

function open() {
  mainWindow = createWindow()
  mainWindow.on('closed', () => { mainWindow = null })
}

function focusMain() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', focusMain)
  app.on('open-url', (e) => { e.preventDefault(); focusMain() }) // grokbot-clone:// just focuses
  app.setAsDefaultProtocolClient('grokbot-clone')

  void app.whenReady().then(() => {
    lockDownSession()
    const ready = ensureServer()
    ready.catch((e) => console.error('[desktop] server:', e))
    registerIpc(() => mainWindow, ready)
    open()
    void ready.then(startDaemon).catch((e) => console.error('[desktop] daemon:', e))
    app.on('activate', () => { if (!mainWindow) open() })
  })

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('before-quit', () => { stopHeartbeat(); stopSpawnedServer() })
}
