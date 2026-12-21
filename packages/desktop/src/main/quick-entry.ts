import { app, BrowserWindow, globalShortcut, screen } from 'electron'
import { join } from 'node:path'
import { getQuickShortcut } from './local-settings'
import { createQuickShortcut } from './shortcuts'
import { clampQuickHeight } from '../renderer/src/lib/quickEntry'
import { secureWindow, webPreferences, wantVibrancy } from './window'

const W = 560
const H = 86 // one row + the card's shadow margin; the renderer reports the real height via resize()
const BLUR_GRACE_MS = 300 // app.focus({steal}) can blur the window we are about to show

/** The floating quick-entry window (built hidden at start, so the first shortcut press is instant) and its global shortcut. */
export function createQuickEntry() {
  let win: BrowserWindow | null = null
  let shownAt = 0
  let pending = 0
  let glass = true // Liquid Glass default; the main window reports the real switch (setGlass)
  const shortcut = createQuickShortcut(globalShortcut, () => toggle())

  function ensure(): BrowserWindow {
    if (win && !win.isDestroyed()) return win
    const vibrant = glass && wantVibrancy()
    const w = new BrowserWindow({
      width: W, height: H, show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true,
      icon: join(__dirname, '../../build/icon.png'),
      ...(vibrant
        // Liquid Glass: a rounded native-vibrancy panel; the OS draws the corners and shadow
        ? { hasShadow: true, transparent: false, roundedCorners: true, backgroundColor: '#00000000', vibrancy: 'popover' as const, visualEffectState: 'active' as const, webPreferences: { ...webPreferences(), additionalArguments: ['--boathouse-vibrancy'] } }
        : { hasShadow: false, transparent: true, backgroundColor: '#00000000', webPreferences: webPreferences() }), // the card draws its own radius + shadow; vibrancy would fill the whole rectangle
    })
    w.setAlwaysOnTop(true, 'floating')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true }) // without skip, Electron turns the whole app into a UIElement (no menu bar name, no Cmd+Tab)
    secureWindow(w, '#/quick')
    w.on('blur', () => { if (Date.now() - shownAt > BLUR_GRACE_MS) w.hide() })
    w.on('closed', () => { if (win === w) win = null })
    win = w
    return w
  }

  function show(): void {
    const w = ensure()
    const go = () => {
      if (w.isDestroyed()) return
      const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      w.setPosition(Math.round(workArea.x + (workArea.width - W) / 2), Math.round(workArea.y + workArea.height * 0.22))
      shownAt = Date.now()
      // Plain show()+focus() leaves the window non-key when another app is frontmost on macOS; stealing activation makes it key.
      if (process.platform === 'darwin') app.focus({ steal: true })
      w.show(); w.focus(); w.webContents.focus()
    }
    const id = ++pending // a second press before the first load finishes cancels it instead of racing
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => { if (id === pending) go() })
    else go()
  }
  function toggle(): void {
    if (win && !win.isDestroyed() && win.isVisible()) win.hide()
    else if (pending && win?.webContents.isLoading()) pending++ // pressed again while the first open is still loading: cancel it
    else show()
  }

  return {
    /** The Liquid Glass switch changed: drop the cached window so the next ensure() builds the matching variant. */
    setGlass: (on: boolean) => {
      if (on === glass) return
      glass = on
      if (!win || win.isDestroyed()) return
      const w = win; win = null; pending++ // a show waiting on the old window's load must not fire
      w.destroy()
      if (app.isReady()) ensure() // rebuild now (hidden), so the next shortcut press is as instant as the first; the new window reads the look the renderer cached before it reported the switch
    },
    window: () => (win && !win.isDestroyed() ? win : null),
    hide: () => { pending++; win?.hide() },
    /** The renderer reports its content height; keeps x, top and width. */
    resize: (h: unknown) => { const n = clampQuickHeight(h); if (win && !win.isDestroyed() && n) win.setBounds({ ...win.getBounds(), width: W, height: n }) },
    toggle,
    /** Registers the stored shortcut at app start; a conflict leaves quick entry unbound until the owner picks another. */
    start: () => { ensure(); return shortcut.register(getQuickShortcut()) },
    setShortcut: (accel: string) => shortcut.register(accel),
    /** Releases only this binding (index.ts calls unregisterAll at quit for the rest). */
    release: () => shortcut.release(),
  }
}
export type QuickEntry = ReturnType<typeof createQuickEntry>
