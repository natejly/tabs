import { IMSG_PANES, type ImsgPane } from '@boathouse/protocol'

const BASE = 'x-apple.systempreferences:com.apple.preference.security?'
const PANE_URLS: Record<ImsgPane, string> = {
  files: `${BASE}Privacy_AllFiles`,
  automation: `${BASE}Privacy_Automation`,
  contacts: `${BASE}Privacy_Contacts`,
}
/** Panes SnapShots sends the owner to; the permission helper watches these (privacy-helper.ts). */
export const SNAP_PANES = { screen: `${BASE}Privacy_ScreenCapture`, accessibility: `${BASE}Privacy_Accessibility` } as const
export type SnapPane = keyof typeof SNAP_PANES

/** Pane name -> its fixed Settings URL; null for anything that is not one of IMSG_PANES or SNAP_PANES. The renderer never supplies a URL. */
export function privacyPaneUrl(pane: unknown): string | null {
  if (typeof pane !== 'string') return null
  if (Object.hasOwn(SNAP_PANES, pane)) return SNAP_PANES[pane as SnapPane]
  return (IMSG_PANES as readonly string[]).includes(pane) ? PANE_URLS[pane as ImsgPane] : null
}
