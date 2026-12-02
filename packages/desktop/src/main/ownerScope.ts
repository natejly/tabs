/** The owner's tabs a Bot is told about are the ones in that Bot's own tab set. The renderer says which Bot each of its web tabs belongs to (guest id -> Bot id); a tab it has not reported is in nobody's set. Only the listing is scoped: grants (take, hand, give) are unchanged. */
export type OwnerTabInfo = { id: string }
export function scopeOwnerTabs<T extends OwnerTabInfo>(result: unknown, agentId: string, ownerOf: ReadonlyMap<number, string>): unknown {
  const r = result as { tabs?: T[] } | null
  if (!r || !Array.isArray(r.tabs)) return result
  return { ...r, tabs: r.tabs.filter((t) => ownerOf.get(Number(t.id.slice(1))) === agentId) }
}
