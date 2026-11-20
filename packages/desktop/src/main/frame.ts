/** Collapsed sidebar width. Was 72; +32 so the traffic-light cluster fits. */
export const RAIL_MIN = 104
/** Icon tile width (.rail-tile). The lights line up with its left edge. */
export const RAIL_TILE = 48
/** --s-12. Sidebar header row (.rail-drag) the lights sit in. */
export const RAIL_HEADER = 48
/** macOS standard window button since Big Sur. */
export const TRAFFIC_BUTTON = 14

/** Native macOS button pitch (center to center). Electron keeps native spacing. */
export const TRAFFIC_PITCH = 20
/** Native cluster width: 3 buttons at native pitch. */
export const TRAFFIC_CLUSTER = TRAFFIC_PITCH * 2 + TRAFFIC_BUTTON
/** Left inset that centers the native cluster in the collapsed rail. */
export const TRAFFIC_INSET = (RAIL_MIN - TRAFFIC_CLUSTER) / 2

/** Left inset of a centered tile in the collapsed rail. */
export const railInset = () => (RAIL_MIN - RAIL_TILE) / 2

/** macOS window chrome. Other platforms get the default frame. */
export function darwinFrame(platform: string) {
  if (platform !== 'darwin') return {}
  return {
    titleBarStyle: 'hiddenInset' as const,
    trafficLightPosition: { x: TRAFFIC_INSET, y: (RAIL_HEADER - TRAFFIC_BUTTON) / 2 },
  }
}
