/** Collapsed sidebar width. Was 72; +32 so the traffic-light cluster fits. */
export const RAIL_MIN = 104
/** Icon tile width (.rail-tile). The lights line up with its left edge. */
export const RAIL_TILE = 48
/** --s-12. Sidebar header row (.rail-drag) the lights sit in. */
export const RAIL_HEADER = 48
/** macOS standard window button since Big Sur. */
export const TRAFFIC_BUTTON = 14

/** Left inset of a centered tile in the collapsed rail. */
export const railInset = () => (RAIL_MIN - RAIL_TILE) / 2

/** macOS window chrome. Other platforms get the default frame. */
export function darwinFrame(platform: string) {
  if (platform !== 'darwin') return {}
  return {
    titleBarStyle: 'hiddenInset' as const,
    trafficLightPosition: { x: railInset(), y: (RAIL_HEADER - TRAFFIC_BUTTON) / 2 },
  }
}
