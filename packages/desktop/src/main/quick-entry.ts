import { BrowserWindow, globalShortcut, screen } from 'electron'
import { join } from 'node:path'
import { getVoice } from './local-settings'
import { createQuickShortcut } from './voice'
import { secureWindow, webPreferences } from './window'

const W = 560
const H = 132

/** The floating quick-entry window (lazy, then kept hidden for instant reopen) and its global shortcut. */
export function createQuickEntry() {
  let win: BrowserWindow | null = null
  const shortcut = createQuickShortcut(globalShortcut, () => toggle())

  function ensure(): BrowserWindow {
    if (win && !win.isDestroyed()) return win
    const w = new BrowserWindow({
      width: W, height: H, show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: true, transparent: process.platform === 'darwin',
      icon: join(__dirname, '../../build/icon.png'),
      ...(process.platform === 'darwin' && { vibrancy: 'under-window' as const, visualEffectState: 'active' as const }),
      webPreferences: webPreferences(),
    })
    w.setAlwaysOnTop(true, 'floating')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    secureWindow(w, '#/quick')
    w.on('blur', () => w.hide())
    w.on('closed', () => { if (win === w) win = null })
    win = w
    return w
  }

  function show(): void {
    const w = ensure()
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    w.setPosition(Math.round(workArea.x + (workArea.width - W) / 2), Math.round(workArea.y + workArea.height * 0.22))
    w.show()
    w.focus()
  }
  function toggle(): void {
    if (win && !win.isDestroyed() && win.isVisible()) win.hide()
    else show()
  }

  return {
    window: () => (win && !win.isDestroyed() ? win : null),
    hide: () => win?.hide(),
    toggle,
    /** Registers the stored shortcut at app start; a conflict leaves quick entry unbound until the owner picks another. */
    start: () => shortcut.register(getVoice().shortcut),
    setShortcut: (accel: string) => shortcut.register(accel),
    /** Releases only this binding (index.ts calls unregisterAll at quit for the rest). */
    release: () => shortcut.release(),
  }
}
export type QuickEntry = ReturnType<typeof createQuickEntry>
