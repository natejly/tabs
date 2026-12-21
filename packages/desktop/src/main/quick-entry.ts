import { BrowserWindow, globalShortcut, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import { getQuickShortcut } from './local-settings'
import { createQuickShortcut } from './shortcuts'
import { clampQuickHeight } from '../renderer/src/lib/quickEntry'
import { followLook, secureWindow, webPreferences, wantVibrancy, windowBg } from './window'
import { QUICK_ALL_SPACES, QUICK_W as W, quickWindowOptions } from './quickWindow'

const BLUR_GRACE_MS = 300 // showing a panel can still blur it once while the first key event settles

/** The floating quick-entry window (built hidden at start, so the first shortcut press is instant) and its global shortcut. */
export function createQuickEntry() {
  let win: BrowserWindow | null = null
  let shownAt = 0
  let pending = 0
  const shortcut = createQuickShortcut(globalShortcut, () => toggle())

  function ensure(): BrowserWindow {
    if (win && !win.isDestroyed()) return win
    // NM-022: both Liquid Glass modes get the same rounded vibrancy panel (the OS draws corner and shadow); the page paints no card.
    const vibrant = wantVibrancy()
    const w = new BrowserWindow({
      ...quickWindowOptions({ platform: process.platform, vibrant, opaqueBg: windowBg(), dark: nativeTheme.shouldUseDarkColors }),
      icon: join(__dirname, '../../build/icon.png'),
      webPreferences: { ...webPreferences(), ...(vibrant && { additionalArguments: ['--boathouse-vibrancy'] }) },
    })
    w.setAlwaysOnTop(true, 'floating')
    w.setVisibleOnAllWorkspaces(true, { ...QUICK_ALL_SPACES })
    followLook(w) // material and background follow light or dark (and Reduce Transparency) live, like the main window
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
      // A non-activating panel can become key without raising Tabs over the app the owner was in.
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
    /** The Liquid Glass switch changed. The window is the same vibrancy panel in both modes (NM-022); the page restyles itself, so nothing rebuilds. */
    setGlass: (_on: boolean) => {},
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
