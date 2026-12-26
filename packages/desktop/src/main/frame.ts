/** Collapsed sidebar width (the mockup's 76). The 54px traffic-light cluster plus its 14px inset fits. */
export const RAIL_MIN = 76
/** Icon tile width (.rail-tile). The lights line up with its left edge. */
export const RAIL_TILE = 48
/** --s-2. Frame gap around the inset panel (left, right and bottom; the window row is above it). */
export const FRAME_GAP = 8
/** macOS standard window button since Big Sur. */
export const TRAFFIC_BUTTON = 14

/** Button pitch (centre to centre) before macOS 26. AppKit fixes it; Electron sets the origin only (LIMITS.md L-05). */
export const TRAFFIC_PITCH = 20
/** macOS 26 and later: measured 23 pt pitch on 14 pt buttons (capture NM-D1 chrome-metrics: circles at x 12 / 35 / 58). */
export const TRAFFIC_PITCH_26 = 23
/** Cluster width before macOS 26: 3 buttons at that pitch. */
export const TRAFFIC_CLUSTER = TRAFFIC_PITCH * 2 + TRAFFIC_BUTTON
/** Cluster width on macOS 26 and later. */
export const TRAFFIC_CLUSTER_26 = TRAFFIC_PITCH_26 * 2 + TRAFFIC_BUTTON
/** Lights' left inset from the window corner: Chrome's x=20 on macOS 15 and earlier (chrome-visual-002). Mirrored by --traffic-inset in structure.css. */
export const TRAFFIC_INSET = 20
/** The window row's height (.window-row, .top-rail): one drag strip across the window top, above the sidebar and the main panel. Chrome's kTabStripHeight is 41 (6 top gap + 35 tab); the panel below is pulled up 1px so the toolbar overlaps it (kTabstripToolbarOverlap), 41 + 46 - 1 = 86. */
export const TOP_RAIL_H = 41
/** The line the traffic lights, the sidebar toggle and the Bot pill share: the centre of Chrome's 54x16 button box at y=11 (chrome-visual-002), 19px from the top. Mirrored by --top-rail-cy in structure.css; frame.test checks both. */
export const TOP_RAIL_CENTRE = 19
/** Lights' top inset: puts the 14px buttons' centre on TOP_RAIL_CENTRE. */
export const TRAFFIC_Y = TOP_RAIL_CENTRE - TRAFFIC_BUTTON / 2 // 12

/** Left inset of a centered tile in the collapsed rail. */
export const railInset = () => (RAIL_MIN - RAIL_TILE) / 2

/** macOS window chrome. Other platforms get the default frame. */
/** macOS 26 (Darwin 25+): HIG unified compact row puts the lights at x 12 (REFERENCE-HIG 4.1). Electron places the 14 pt circle's top edge at y, so y is the shared line minus half a button (measured: y 10 drew the centre at 17 on a row whose line is 19). */
export const TRAFFIC_26 = { x: 12, y: TRAFFIC_Y }
export const isMacOS26 = (osRelease: string) => Number.parseInt(osRelease, 10) >= 25

/** Where the lights are for this release: origin x, centre y and cluster width, as the renderer's --traffic-x, --traffic-cy and --traffic-w (main/chromeMetrics.ts publishes them after the window shows). `pos` is win.getWindowButtonPosition() when Electron reports one. */
export function trafficMetrics(osRelease: string, pos: { x: number; y: number } | null): { x: number; cy: number; w: number } {
  const o = pos ?? (isMacOS26(osRelease) ? TRAFFIC_26 : { x: TRAFFIC_INSET, y: TRAFFIC_Y })
  return { x: o.x, cy: o.y + TRAFFIC_BUTTON / 2, w: isMacOS26(osRelease) ? TRAFFIC_CLUSTER_26 : TRAFFIC_CLUSTER }
}

export function darwinFrame(platform: string, osRelease = '') {
  if (platform !== 'darwin') return {}
  return {
    titleBarStyle: 'hiddenInset' as const,
    trafficLightPosition: isMacOS26(osRelease) ? TRAFFIC_26 : { x: TRAFFIC_INSET, y: TRAFFIC_Y },
  }
}

/** Windows and Linux: no native title bar, only the system buttons drawn over the app's own top row (the renderer pads .window-row by env(titlebar-area-*)). */
export const overlayColors = (dark: boolean) => ({ color: '#00000000', symbolColor: dark ? '#e6e6e6' : '#1f1f1f', height: TOP_RAIL_CENTRE * 2 }) // the system centres its buttons in this height, so they share the row's centre line
export const overlayFrame = (platform: string, dark: boolean) => (platform === 'darwin' ? {} : { titleBarStyle: 'hidden' as const, titleBarOverlay: overlayColors(dark) })

/**
 * What lets the desktop show through the frame. macOS: native vibrancy. Windows 11 22H2 and later: acrylic. Linux: a transparent window, with no blur (no desktop offers one an app can rely on),
 * so the page tints it much more heavily (glass.css html.backdrop-clear). BOATHOUSE_OPAQUE_WINDOW=1 turns the Linux and Windows ones off, for a desktop without compositing.
 */
export type Backdrop = 'vibrancy' | 'acrylic' | 'clear' | null
export function backdropFor(platform: string, osRelease: string, env: { reduced?: boolean; opaque?: boolean } = {}): Backdrop {
  if (env.reduced) return null
  if (platform === 'darwin') return 'vibrancy'
  if (env.opaque) return null
  if (platform === 'win32') return Number(osRelease.split('.')[2]) >= 22621 ? 'acrylic' : null
  return platform === 'linux' ? 'clear' : null
}

/** Native vibrancy material per appearance. 'sidebar' is already a bright wash in light, so the light frame tint over it read as opaque; 'popover' lets the desktop through there (measured over a striped backdrop). Dark keeps 'sidebar'. */
export const vibrancyMaterial = (dark: boolean) => (dark ? 'sidebar' : 'popover') as 'sidebar' | 'popover'
