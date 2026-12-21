// NM-022: the quick-entry window options, pure so a test can pin them without Electron.

/** Spotlight-style: show over a full-screen Space. Without skipTransformProcessType Electron turns the whole app into a UIElement (no menu bar name, Dock icon flicker). */
export const QUICK_ALL_SPACES = { visibleOnFullScreen: true, skipTransformProcessType: true } as const

/** Window width; the height follows the content (the renderer reports it). */
export const QUICK_W = 560
export const QUICK_H = 60 // one 56 pt row plus a hair; the renderer reports the real height via resize()

export type QuickWindowInput = {
  platform: NodeJS.Platform
  /** macOS and Reduce Transparency off: a vibrancy panel; otherwise an opaque rounded window. */
  vibrant: boolean
  /** Opaque fallback colour (the app's window background). */
  opaqueBg: string
  /** The effective appearance (nativeTheme.shouldUseDarkColors): dark gets the sidebar material, light the popover one, as the main window does. followLook keeps it live. */
  dark?: boolean
}

/**
 * One rounded vibrancy HUD panel with the OS corner and shadow. Both Liquid Glass modes use it: the window is the only surface
 * (the page paints no card, no CSS blur, no border). `type: 'panel'` on macOS makes an NSPanel, so showing it never raises Tabs over the app the owner was in.
 */
export function quickWindowOptions({ platform, vibrant, opaqueBg, dark = false }: QuickWindowInput) {
  return {
    width: QUICK_W, height: QUICK_H, show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true,
    hasShadow: true, roundedCorners: true, transparent: false,
    ...(platform === 'darwin' && { type: 'panel' as const }),
    ...(vibrant
      ? { backgroundColor: '#00000000', vibrancy: (dark ? 'sidebar' : 'popover') as 'sidebar' | 'popover', visualEffectState: 'active' as const }
      : { backgroundColor: opaqueBg }),
  }
}
