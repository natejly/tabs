/** Collapsed sidebar width (the mockup's 76). The 54px traffic-light cluster plus its 14px inset fits. */
export const RAIL_MIN = 76
/** Icon tile width (.rail-tile). The lights line up with its left edge. */
export const RAIL_TILE = 48
/** --s-2. Frame gap around the inset panel (left, right and bottom; the window row is above it). */
export const FRAME_GAP = 8
/** macOS standard window button since Big Sur. */
export const TRAFFIC_BUTTON = 14

/** Native macOS button pitch (center to center). Electron keeps native spacing. */
export const TRAFFIC_PITCH = 20
/** Native cluster width: 3 buttons at native pitch. */
export const TRAFFIC_CLUSTER = TRAFFIC_PITCH * 2 + TRAFFIC_BUTTON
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
/** macOS 26 (Darwin 25+) draws a 62x18 button box that Chrome pins at x=12, y=10 (chrome-visual-002); earlier releases use the 54x16 box at x=20, y=11. */
export const TRAFFIC_26 = { x: 12, y: 10 }
export const isMacOS26 = (osRelease: string) => Number.parseInt(osRelease, 10) >= 25

export function darwinFrame(platform: string, osRelease = '') {
  if (platform !== 'darwin') return {}
  return {
    titleBarStyle: 'hiddenInset' as const,
    trafficLightPosition: isMacOS26(osRelease) ? TRAFFIC_26 : { x: TRAFFIC_INSET, y: TRAFFIC_Y },
  }
}

/** Windows and Linux: no native title bar, only the system buttons drawn over the app's own top row (the renderer pads .window-row by env(titlebar-area-*)). */
export const overlayColors = (dark: boolean) => ({ color: '#00000000', symbolColor: dark ? '#e6e6e6' : '#1f1f1f', height: TOP_RAIL_H })
export const overlayFrame = (platform: string, dark: boolean) => (platform === 'darwin' ? {} : { titleBarStyle: 'hidden' as const, titleBarOverlay: overlayColors(dark) })

/** Native vibrancy material per appearance. 'sidebar' is already a bright wash in light, so the light frame tint over it read as opaque; 'popover' lets the desktop through there (measured over a striped backdrop). Dark keeps 'sidebar'. */
export const vibrancyMaterial = (dark: boolean) => (dark ? 'sidebar' : 'popover') as 'sidebar' | 'popover'
