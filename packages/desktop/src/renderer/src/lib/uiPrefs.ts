import type { Settings } from '@boathouse/protocol'

/** The few settings plain (non-React) code needs when the owner acts: confirmations on unpin and archive, where a subagent or side chat opens. context.tsx keeps it current. */
const prefs = { confirmUnpin: false, confirmArchive: false, sideOpen: 'tab' as 'tab' | 'main' }
export const setUiPrefs = (s: Pick<Settings, 'confirmUnpin' | 'confirmArchive' | 'subagentClick'>): void => {
  prefs.confirmUnpin = s.confirmUnpin === true
  prefs.confirmArchive = s.confirmArchive === true
  prefs.sideOpen = s.subagentClick === 'main' ? 'main' : 'tab'
}
export const uiPrefs = (): Readonly<typeof prefs> => prefs
