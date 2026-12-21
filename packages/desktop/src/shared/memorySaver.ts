// Chrome's Memory Saver for owner Browser tabs: pure rules, Electron-free so tests load them directly.
export interface TabFacts {
  /** The tab is in front. */ active: boolean
  /** ms since the tab was last in front. */ idleMs: number
  /** Memory Saver's inactivity time in minutes. */ afterMinutes: number
  audible: boolean; muted: boolean
  /** Camera, microphone or screen allowed on the page, or the tab is being recorded. */ capturing: boolean
  /** A Bot drives this tab, or the owner shared a login of this site with a Bot. */ botHas: boolean
  /** A file page (its address is a per-launch token), a pinned site, a page still loading or crashed, or no address yet: nothing to come back to. */ unrestorable: boolean
  /** Unsent form input found in the page. `null` = the page could not be asked, which counts as unsent. */ dirty: boolean | null
  discarded: boolean
}
/** Whether the tab may be discarded now. Every guard fails closed. */
export function canDiscard(t: TabFacts): boolean {
  if (t.active || t.discarded || t.unrestorable) return false
  if (t.audible || t.muted || t.capturing || t.botHas) return false // a muted tab was playing sound: Chrome keeps it too
  if (t.dirty !== false) return false
  return t.idleMs >= t.afterMinutes * 60_000
}
/** Cheap checks first, so the page is only asked about form input once the rest allows a discard. */
export const dueForDiscard = (t: Omit<TabFacts, 'dirty'>): boolean => canDiscard({ ...t, dirty: false })
/** Runs in the page: text typed into a field or editor that differs from what the page loaded with. */
export const DIRTY_SCRIPT = `(() => { for (const e of document.querySelectorAll('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) {
  if (e.isContentEditable) { if ((e.textContent || '').trim()) return true; continue }
  const t = (e.type || '').toLowerCase()
  if (['hidden','button','submit','reset','image','file'].includes(t)) continue
  if (t === 'checkbox' || t === 'radio') { if (e.checked !== e.defaultChecked) return true }
  else if (e.tagName === 'SELECT') { if ([...e.options].some((o) => o.selected !== o.defaultSelected)) return true }
  else if (e.value !== e.defaultValue) return true
} return false })()`
