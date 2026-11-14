/** Strip display order: tabs split-screened together sit contiguous at the first one's position, in pane order. Derived, never persisted, so unsplitting restores the stored order. */
export function groupedTabs<T extends { id: string }>(tabs: T[], paneIds: string[]): { order: T[]; grouped: Set<string> } {
  const byId = new Map(tabs.map((t) => [t.id, t]))
  const members = paneIds.filter((id) => byId.has(id)) // bare main:<bot> panes have no tab
  if (members.length < 2) return { order: tabs, grouped: new Set() }
  const grouped = new Set(members)
  const first = tabs.find((t) => grouped.has(t.id))!
  const order = tabs.flatMap((t) => (t === first ? members.map((id) => byId.get(id)!) : grouped.has(t.id) ? [] : [t]))
  return { order, grouped }
}
