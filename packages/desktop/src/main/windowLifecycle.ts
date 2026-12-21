import { app, dialog, screen, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import { isCrashReason, makeQuitGate, quitPrompt, reloadDelay, restorableBounds, type SavedWindow } from './windowLifecycleLogic'
import { t } from '../shared/i18n'

const file = () => dataFile('window-state.json')

/** Bounds for the next main window: the last saved ones when still on a display. */
export function savedBounds() {
  return restorableBounds(readJsonObject<SavedWindow>(file()), screen.getAllDisplays().map((d) => d.workArea))
}

/** Saves size, position, maximized and full screen shortly after each change (normal bounds while maximized or full screen). */
export function trackWindowState(win: BrowserWindow): void {
  let t: NodeJS.Timeout | undefined
  const save = () => {
    if (win.isDestroyed() || win.isMinimized()) return
    try { writeFileAtomic(file(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized(), fullScreen: win.isFullScreen() })) } catch { /* disk full: restore falls back to the default size */ }
  }
  const later = () => { clearTimeout(t); t = setTimeout(save, 400) }
  win.on('resize', later); win.on('move', later); win.on('maximize', later); win.on('unmaximize', later); win.on('enter-full-screen', later); win.on('leave-full-screen', later)
  win.on('close', () => { clearTimeout(t); save() })
}

/** Reloads the page when its renderer dies, with backoff; the counter resets after a minute of staying up. */
export function reloadOnCrash(win: BrowserWindow): void {
  let attempt = 0
  let stable: NodeJS.Timeout | undefined
  win.webContents.on('render-process-gone', (_e, d) => {
    if (!isCrashReason(d.reason) || win.isDestroyed()) return
    clearTimeout(stable)
    const wait = reloadDelay(attempt++)
    if (wait === null) return // keeps failing: leave the window so the owner can close and reopen it
    setTimeout(() => { if (!win.isDestroyed()) win.webContents.reload() }, wait)
    stable = setTimeout(() => { attempt = 0 }, 60_000)
    stable.unref()
  })
}

/** True when the owner chose to quit (or nothing is running). */
export async function confirmQuitRunning(win: BrowserWindow | null, running: number): Promise<boolean> {
  if (running === 0) return true
  const { message, detail } = quitPrompt(running)
  const ask = { type: 'warning' as const, message, detail, buttons: [t('Quit'), t('Cancel')], defaultId: 1, cancelId: 1 }
  const r = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, ask) : await dialog.showMessageBox(ask)
  return r.response === 0
}

export const quitNow = (): void => app.quit()

/** Turns the Quit menu item into Chrome's hold-to-quit: Cmd+Q alone shows a hint; the menu click, the tray and the Dock still quit at once. */
export function holdToQuit(item: MenuItemConstructorOptions, deps: { enabled(): boolean; hint(): void; quit(): void; mode?(): 'hold' | 'double' }): MenuItemConstructorOptions {
  const gate = makeQuitGate(deps.mode)
  const { role: _role, ...rest } = item
  return { ...rest, click: (_i, _w, ev) => { if (!ev.triggeredByAccelerator || !deps.enabled() || gate(Date.now()) === 'quit') deps.quit(); else deps.hint() } }
}
