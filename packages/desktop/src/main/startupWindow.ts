import { app, BrowserWindow, clipboard, dialog, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataFile, logsDir } from './paths'
import { redact, rememberSecret } from '@boathouse/protocol/redact'
import { readLocalToken } from './server'
import { lifecycle } from './state'
import { logTail, redactLog, splashText, startupFailureDetail, startupFailureText } from './windowLifecycleLogic'

const readStep = (): { step: number; of: number } | null => {
  try { const j = JSON.parse(readFileSync(dataFile('upgrade-progress.json'), 'utf8')) as { step?: unknown; of?: unknown }; return typeof j.step === 'number' && typeof j.of === 'number' ? { step: j.step, of: j.of } : null } catch { return null }
}
const page = (text: string) => `data:text/html;charset=utf-8,${encodeURIComponent(`<meta charset=utf-8><body style="margin:0;display:grid;place-items:center;height:100vh;font:13px system-ui;color-scheme:dark;background:transparent;color:CanvasText;-webkit-app-region:drag;user-select:none"><p id=t>${text}</p>`)}`

let splash: BrowserWindow | null = null
let asking = false // a question is open: the splash, always on top, would cover it
/** A small splash while the server takes longer than 1.5 s to answer (first start, a database upgrade). Resolves to a closer. */
export function showSplashWhenSlow(ready: Promise<unknown>): void {
  let win: BrowserWindow | null = null
  const timer = setTimeout(() => {
    win = splash = new BrowserWindow({ width: 320, height: 120, frame: false, vibrancy: 'hud', visualEffectState: 'active', roundedCorners: true, hasShadow: true, backgroundColor: '#00000000', resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, show: false, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true } })
    void win.loadURL(page(splashText(readStep())))
    win.once('ready-to-show', () => { if (!asking) win?.showInactive() })
    const poll = setInterval(() => { if (win && !win.isDestroyed()) void win.webContents.executeJavaScript(`document.getElementById('t').textContent=${JSON.stringify(splashText(readStep()))}`).catch(() => {}) }, 400)
    win.on('closed', () => { clearInterval(poll); win = splash = null })
  }, 1500)
  const done = () => { clearTimeout(timer); if (win && !win.isDestroyed()) win.close() }
  void ready.then(done, done)
}

/** Another program has the server's port, at the start or (`again`) after the app was connected. True: the owner has closed it, try again. */
export async function askPortTaken(why: string, again: boolean): Promise<boolean> {
  asking = true
  splash?.hide()
  const r = await dialog.showMessageBox({ type: 'warning', message: again ? 'Tabs lost its server' : 'Tabs could not start its server', detail: why, buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1 })
  asking = false
  if (r.response === 0) return (splash?.showInactive(), true)
  lifecycle.isQuitting = true
  app.quit()
  return false
}

/** The recovery dialog when the server cannot start: the reason the server gave, else the error with the end of server.log. Open logs, Copy details (always with the log), Quit. */
export async function showStartupFailure(err: unknown): Promise<void> {
  const message = redact(err instanceof Error ? err.message : String(err))
  let log = ''
  try { log = logTail(readFileSync(join(logsDir(), 'server.log'), 'utf8')) } catch { /* no log yet */ }
  try { rememberSecret(readLocalToken()) } catch { /* none yet */ } // hidden wherever the log has it
  const detail = startupFailureText(message, log, Date.now() - process.uptime() * 1000)
  for (;;) {
    const r = await dialog.showMessageBox({ type: 'error', message: 'Tabs could not start its server', detail, buttons: ['Quit', 'Open logs', 'Copy details'], defaultId: 0, cancelId: 0 })
    if (r.response === 1) shell.showItemInFolder(logsDir())
    else if (r.response === 2) clipboard.writeText(startupFailureDetail(message, redactLog(log)))
    else return void app.quit()
  }
}
