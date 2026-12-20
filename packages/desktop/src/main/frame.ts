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
/** Lights' left inset from the window corner: Chrome's native-looking 14px, not the 8px frame gap. Mirrored by --traffic-inset in structure.css. */
export const TRAFFIC_INSET = 14
/** The window row's height (.window-row, .top-rail): one drag strip across the window top, above the sidebar and the main panel. */
export const TOP_RAIL_H = 40
/** The row's vertical centre. The traffic lights, the sidebar toggle and the Bot pill all sit on this line (the way Chrome centres its lights on the tab row). Mirrored by --top-rail-cy in structure.css; frame.test checks both. */
export const TOP_RAIL_CENTRE = TOP_RAIL_H / 2
/** Lights' top inset: puts the 14px buttons' centre on TOP_RAIL_CENTRE. */
export const TRAFFIC_Y = TOP_RAIL_CENTRE - TRAFFIC_BUTTON / 2

/** Left inset of a centered tile in the collapsed rail. */
export const railInset = () => (RAIL_MIN - RAIL_TILE) / 2

/** macOS window chrome. Other platforms get the default frame. */
export function darwinFrame(platform: string) {
  if (platform !== 'darwin') return {}
  return {
    titleBarStyle: 'hiddenInset' as const,
    trafficLightPosition: { x: TRAFFIC_INSET, y: TRAFFIC_Y },
  }
}

/** Windows and Linux: no native title bar, only the system buttons drawn over the app's own top row (the renderer pads .window-row by env(titlebar-area-*)). */
export const overlayColors = (dark: boolean) => ({ color: '#00000000', symbolColor: dark ? '#e6e6e6' : '#1f1f1f', height: TOP_RAIL_H })
export const overlayFrame = (platform: string, dark: boolean) => (platform === 'darwin' ? {} : { titleBarStyle: 'hidden' as const, titleBarOverlay: overlayColors(dark) })

/** Native vibrancy material per appearance. 'sidebar' is already a bright wash in light, so the light frame tint over it read as opaque; 'popover' lets the desktop through there (measured over a striped backdrop). Dark keeps 'sidebar'. */
export const vibrancyMaterial = (dark: boolean) => (dark ? 'sidebar' : 'popover') as 'sidebar' | 'popover'
