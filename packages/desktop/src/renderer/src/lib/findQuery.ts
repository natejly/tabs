/** The find bar's query, shared by every Browser tab in this window (Chrome's find pasteboard): a tab opens its bar with the last search. */
let q = ''
export const lastFind = (): string => q
export const setLastFind = (v: string): void => { q = v }

export type Box = { x: number; y: number; width: number; height: number }
/** Chrome's find-bar dodge (kMinFindWndDistanceFromSelection): true when the match lies within 5 px of the bar, so the bar should move to the other side. */
export const coversMatch = (bar: Box, match: Box, gap = 5): boolean =>
  match.x < bar.x + bar.width + gap && match.x + match.width > bar.x - gap && match.y < bar.y + bar.height + gap && match.y + match.height > bar.y - gap
