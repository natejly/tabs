import { IMSG_PANES, type ImsgPane } from '@boathouse/protocol'

const PANE_URLS: Record<ImsgPane, string> = {
  files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
  contacts: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts',
}

/** Pane name -> its fixed Settings URL; null for anything that is not one of IMSG_PANES. The renderer never supplies a URL. */
export function privacyPaneUrl(pane: unknown): string | null {
  return typeof pane === 'string' && (IMSG_PANES as readonly string[]).includes(pane) ? PANE_URLS[pane as ImsgPane] : null
}
