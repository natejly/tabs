/** What ⌘W does once no popover, menu or dialog is open (NM-017). Pure: renderer/components/Stage.tsx asks, test/windowLifecycle.test.ts pins it.
 *  Chrome's meaning in a Browser tab (the last tab takes the window with it), the app's meaning for a thread or Stage tab, the window otherwise (it hides, per main/windowLifecycle: Dock click brings it back). */
export type CloseAction = 'close-tab' | 'close-tab-and-window' | 'hide-stage' | 'close-window'

export interface CloseState {
  /** The Stage's own view is the active one (not Settings or another page). */
  active: boolean
  /** The Stage is showing. */
  shown: boolean
  /** What is lit in the tab strip, or in front: nothing, a pinned page (not closable here), or a tab that can close. */
  target: 'none' | 'pinned' | 'item'
  /** The key came from focus inside an owner's Browser tab. */
  web: boolean
  /** That tab is the only page tab. */
  lastTab: boolean
}

export function closeAction(s: CloseState): CloseAction {
  if (!s.active || !s.shown) return 'close-window'
  if (s.target !== 'item') return 'hide-stage'
  return s.web && s.lastTab ? 'close-tab-and-window' : 'close-tab'
}
