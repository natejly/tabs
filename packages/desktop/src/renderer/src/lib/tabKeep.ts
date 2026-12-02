// Keeping Browser tabs alive when they are not shown: a hidden tab stays mounted (its page, scroll and form state intact) so switching back never reloads.
// At most WEB_CAP pages live at once; the least recently viewed beyond that are discarded (unmounted) and load their last address again when shown, like Chrome's tab discarding.
export const KEEP_KINDS: ReadonlySet<string> = new Set(['web'])
export const WEB_CAP = 12

/** Items to keep mounted while hidden although they are not a kept kind: a Bot page the owner took over (Take over). Unmounting it would release the hold and the Bot would silently resume. */
export const heldIds = (items: readonly { id: string; kind: string; ref: string }[], held: Readonly<Record<string, boolean>>): string[] => items.filter((i) => i.kind === 'botweb' && held[i.ref]).map((i) => i.id)

/** Most recently viewed first: what is shown now leads, the rest keep their order. Capped so it never grows with every tab ever opened. */
export const touchMru = (mru: readonly string[], shown: readonly string[], limit = 64): string[] => [...shown, ...mru.filter((id) => !shown.includes(id))].slice(0, limit)

/**
 * The hidden tabs to keep mounted: Browser pages (capped) that were viewed before (a tab opened in the background has no page yet and is not started for this),
 * most recently viewed first, within what is left of the cap after the shown ones. Everything else hidden is discarded.
 */
export function keptTabs(o: { tabs: readonly { id: string; kind: string }[]; shown: readonly string[]; mru: readonly string[]; cap?: number }): string[] {
  const live = new Set(o.tabs.filter((t) => KEEP_KINDS.has(t.kind)).map((t) => t.id))
  const room = Math.max(0, (o.cap ?? WEB_CAP) - o.shown.filter((id) => live.has(id)).length)
  const web = o.mru.filter((id) => live.has(id) && !o.shown.includes(id)).slice(0, room)
  // Every other kind (viewers, files, threads, panes) stays mounted until closed: no LRU. ponytail: bounded by the MRU's 64 entries, raise touchMru's limit if more tabs are open.
  const other = new Set(o.tabs.filter((t) => !KEEP_KINDS.has(t.kind)).map((t) => t.id))
  return [...web, ...o.mru.filter((id) => other.has(id) && !o.shown.includes(id))]
}
