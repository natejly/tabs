import { BrowserWindow, desktopCapturer, globalShortcut, screen, shell, systemPreferences } from 'electron'
import type { OverlaySettings, OverlayShortcutKey } from '@boathouse/protocol'
import { join } from 'node:path'
import { getOverlay } from './local-settings'
import { keepBottomRight, OVERLAY_KEYS, overlayBounds, protectionFor } from './overlayLogic'
import { createQuickShortcut } from './shortcuts'
import { secureWindow, webPreferences } from './window'

const EXPANDED = { width: 420, height: 440 }
const COMPACT = { width: 420, height: 96 }
const SCREEN_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The floating meeting-assist window (lazy, stays up while the owner talks) and its three global shortcuts. */
export function createOverlay(deps: { getMain: () => BrowserWindow | null; showMain: () => void }) {
  let win: BrowserWindow | null = null
  let placed = false
  const send = (ch: string, v: unknown) => { const w = deps.getMain(); if (w && !w.isDestroyed()) w.webContents.send(ch, v) }
  const command = (cmd: 'say' | 'screen') => {
    show()
    const wc = win!.webContents
    if (wc.isLoading()) wc.once('did-finish-load', () => setTimeout(() => wc.send('meetings:overlay:command', cmd), 300))
    else wc.send('meetings:overlay:command', cmd)
  }
  const shortcuts: Record<OverlayShortcutKey, ReturnType<typeof createQuickShortcut>> = {
    toggle: createQuickShortcut(globalShortcut, () => toggle()),
    say: createQuickShortcut(globalShortcut, () => command('say')),
    screen: createQuickShortcut(globalShortcut, () => command('screen')),
  }

  function ensure(): BrowserWindow {
    if (win && !win.isDestroyed()) return win
    const transparent = process.platform === 'darwin'
    const w = new BrowserWindow({
      ...EXPANDED, show: false, frame: false, transparent, ...(transparent && { backgroundColor: '#00000000' }), hasShadow: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      icon: join(__dirname, '../../build/icon.png'),
      ...(transparent && { vibrancy: 'under-window' as const, visualEffectState: 'active' as const }),
      webPreferences: webPreferences(),
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true }) // without skip, Electron turns the whole app into a UIElement (no menu bar name, no Cmd+Tab)
    w.setContentProtection(protectionFor(getOverlay())) // opt-in only; default is visible to screen sharing
    secureWindow(w, '#/overlay')
    w.on('show', () => send('meetings:overlay:visible', true))
    w.on('hide', () => send('meetings:overlay:visible', false))
    w.on('closed', () => { if (win === w) win = null; send('meetings:overlay:visible', false) })
    win = w
    return w
  }

  const place = (w: BrowserWindow) => w.setBounds(overlayBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, w.getBounds()))
  const isVisible = () => !!win && !win.isDestroyed() && win.isVisible()
  function show(): void {
    const w = ensure()
    if (!placed) (place(w), (placed = true))
    w.showInactive()
  }
  function toggle(): void {
    if (isVisible()) win!.hide()
    else show()
  }
  let watching = false // screen is unusable before app ready, so start() subscribes

  async function captureScreen() {
    const w = ensure()
    if (process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen')))
      return { ok: false as const, reason: 'denied' as const, message: 'Screen Recording permission is needed to look at your screen. Allow it in System Settings > Privacy & Security > Screen & System Audio Recording, then relaunch Tabs.' }
    const opacity = w.getOpacity()
    let thumb: Electron.NativeImage | undefined
    try {
      w.setOpacity(0) // keep the overlay out of its own screenshot
      await sleep(150)
      const d = screen.getDisplayMatching(w.getBounds())
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: d.size.width * d.scaleFactor, height: d.size.height * d.scaleFactor } })
      thumb = (sources.find((s) => s.display_id === String(d.id)) ?? sources[0])?.thumbnail
    } finally {
      if (!w.isDestroyed()) w.setOpacity(opacity)
    }
    if (!thumb || thumb.isEmpty()) return { ok: false as const, reason: 'error' as const, message: 'Could not capture the screen. If you just granted Screen Recording, relaunch Tabs.' }
    const img = thumb.getSize().width > 1568 ? thumb.resize({ width: 1568 }) : thumb
    return { ok: true as const, image: { mediaType: 'image/jpeg' as const, data: img.toJPEG(80).toString('base64') } }
  }

  return {
    window: () => (win && !win.isDestroyed() ? win : null),
    show, hide: () => win?.hide(), toggle, isVisible,
    setCompact(on: boolean): void {
      const w = ensure()
      w.setBounds(keepBottomRight(w.getBounds(), on ? COMPACT : EXPANDED), true)
    },
    captureScreen,
    openScreenSettings: async () => { if (process.platform === 'darwin') await shell.openExternal(SCREEN_PANE) },
    openMain: () => deps.showMain(),
    /** Registers the stored shortcuts at app start; a conflict leaves that one unbound until the owner picks another. */
    start(): { ok: boolean; errors: string[] } {
      if (!watching) (screen.on('display-removed', () => { if (isVisible()) place(win!) }), (watching = true))
      const s = getOverlay()
      const errors = OVERLAY_KEYS.flatMap((k) => { const r = shortcuts[k].register(s[k]); return r.ok ? [] : [`${k}: ${r.error}`] })
      return { ok: !errors.length, errors }
    },
    setShortcut: (key: OverlayShortcutKey, accel: string) => shortcuts[key].register(accel),
    /** Live setting change: re-apply content protection and tell the overlay renderer. */
    applySettings(s: OverlaySettings): void {
      if (!win || win.isDestroyed()) return
      win.setContentProtection(protectionFor(s))
      win.webContents.send('meetings:overlay:settings', s)
    },
    /** Releases only these bindings (index.ts calls unregisterAll at quit for the rest). */
    release: () => OVERLAY_KEYS.forEach((k) => shortcuts[k].release()),
  }
}
export type Overlay = ReturnType<typeof createOverlay>
