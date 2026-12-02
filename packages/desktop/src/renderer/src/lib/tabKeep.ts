// Keeping Browser tabs alive when they are not shown: a hidden tab stays mounted (its page, scroll and form state intact) so switching back never reloads.
// At most WEB_CAP pages live at once; the least recently viewed beyond that are discarded (unmounted) and load their last address again when shown, like Chrome's tab discarding.
export const KEEP_KINDS: ReadonlySet<string> = new Set(['web'])
export const WEB_CAP = 12
/** Pinned sites kept alive at once; the rest of the pins load when opened. */
export const PIN_KEEP = 8

/** Items to keep mounted while hidden although they are not a kept kind: a Bot page the owner took over (Take over). Unmounting it would release the hold and the Bot would silently resume. */
export const heldIds = (items: readonly { id: string; kind: string; ref: string }[], held: Readonly<Record<string, boolean>>): string[] => items.filter((i) => i.kind === 'botweb' && held[i.ref]).map((i) => i.id)

/** Most recently viewed first: what is shown now leads, the rest keep their order. Capped so it never grows with every tab ever opened. */
export const touchMru = (mru: readonly string[], shown: readonly string[], limit = 64): string[] => [...shown, ...mru.filter((id) => !shown.includes(id))].slice(0, limit)

/**
 * The hidden tabs to keep mounted: Browser pages (capped) that were viewed before (a tab opened in the background by a page link is started at once; any other has no page yet),
 * most recently viewed first, within what is left of the cap after the shown ones. Everything else hidden is discarded.
 */
export function keptTabs(o: { tabs: readonly { id: string; kind: string; opener?: string }[]; shown: readonly string[]; mru: readonly string[]; cap?: number; /** Pinned sites: kept running in the background (mail and calendar keep their badges and notifications), outside the cap, up to PIN_KEEP. */ pinned?: readonly string[] }): string[] {
  const live = new Set(o.tabs.filter((t) => KEEP_KINDS.has(t.kind)).map((t) => t.id))
  const pins = (o.pinned ?? []).filter((id) => live.has(id)).slice(0, PIN_KEEP)
  for (const id of pins) live.delete(id) // not part of the LRU below
  const room = Math.max(0, (o.cap ?? WEB_CAP) - o.shown.filter((id) => live.has(id)).length)
  // A page link opened in the background (⌘-click) is started at once, as Chrome does, behind the pages viewed before and within the same cap; once viewed it is an ordinary kept tab.
  const warm = o.tabs.filter((t) => t.opener && live.has(t.id) && !o.shown.includes(t.id) && !o.mru.includes(t.id)).map((t) => t.id)
  const web = [...o.mru.filter((id) => live.has(id) && !o.shown.includes(id)), ...warm].slice(0, room)
  // Every other kind (viewers, files, threads, panes) stays mounted until closed: no LRU. ponytail: bounded by the MRU's 64 entries, raise touchMru's limit if more tabs are open.
  const other = new Set(o.tabs.filter((t) => !KEEP_KINDS.has(t.kind)).map((t) => t.id))
  return [...pins.filter((id) => !o.shown.includes(id)), ...web, ...o.mru.filter((id) => other.has(id) && !o.shown.includes(id))]
}
