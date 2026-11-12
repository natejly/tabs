/** Collapsed sidebar width (the mockup's 76). The 54px traffic-light cluster plus its 8px inset fits. */
export const RAIL_MIN = 76
/** Icon tile width (.rail-tile). The lights line up with its left edge. */
export const RAIL_TILE = 48
/** --s-2. Frame gap around the inset panel; the lights sit this far from the top-left corner (equal x/y). */
export const FRAME_GAP = 8
/** macOS standard window button since Big Sur. */
export const TRAFFIC_BUTTON = 14

/** Native macOS button pitch (center to center). Electron keeps native spacing. */
export const TRAFFIC_PITCH = 20
/** Native cluster width: 3 buttons at native pitch. */
export const TRAFFIC_CLUSTER = TRAFFIC_PITCH * 2 + TRAFFIC_BUTTON
/** Lights inset from the window corner, same on both axes. */
export const TRAFFIC_INSET = FRAME_GAP
/** Sidebar header row (.rail-drag): gap + button + gap, so rail content starts right below the lights. */
export const RAIL_HEADER = FRAME_GAP + TRAFFIC_BUTTON + FRAME_GAP

/** Left inset of a centered tile in the collapsed rail. */
export const railInset = () => (RAIL_MIN - RAIL_TILE) / 2

/** macOS window chrome. Other platforms get the default frame. */
export function darwinFrame(platform: string) {
  if (platform !== 'darwin') return {}
  return {
    titleBarStyle: 'hiddenInset' as const,
    trafficLightPosition: { x: TRAFFIC_INSET, y: TRAFFIC_INSET },
  }
}
