/** Collapsed sidebar width (the mockup's 76). The 54px traffic-light cluster plus its 14px inset fits. */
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
/** Lights' left inset from the window corner: Chrome's native-looking 14px, not the 8px frame gap. Mirrored by --traffic-inset in structure.css. */
export const TRAFFIC_INSET = 14
/** Top rail height (.top-rail). */
export const TOP_RAIL_H = 40
/** The top rail's vertical centre in window coordinates: the .main frame gap, its 1px border, half the rail. The traffic lights, the Show sidebar button and the Bot pill all sit on this line (the way Chrome centres its lights on the tab row). Mirrored by --top-rail-cy in structure.css; frame.test checks both. */
export const TOP_RAIL_CENTRE = FRAME_GAP + 1 + TOP_RAIL_H / 2
/** Lights' top inset: puts the 14px buttons' centre on TOP_RAIL_CENTRE. */
export const TRAFFIC_Y = TOP_RAIL_CENTRE - TRAFFIC_BUTTON / 2
/** Sidebar header row (.rail-drag on the Mac): the window's one top row, so rail content starts where the top rail ends (the .main frame gap, border and rail height), clear below the lights. */
export const RAIL_HEADER = FRAME_GAP + 1 + TOP_RAIL_H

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
