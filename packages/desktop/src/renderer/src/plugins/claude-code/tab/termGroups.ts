/** Split terminals (T3's groups): up to four share a pane, side by side or stacked; the rest stand alone. Client-side layout only: the shells themselves are the server's. */
export interface Group { ids: string[]; dir: 'side' | 'stack' }
export const MAX_PER_GROUP = 4

/** Keep the layout in step with the shells that exist: gone ones leave, new ones stand alone at the end. */
export function reconcile(groups: Group[], ids: string[]): Group[] {
  const live = new Set(ids)
  const kept = groups.map((g) => ({ ...g, ids: g.ids.filter((i) => live.has(i)) })).filter((g) => g.ids.length)
  const placed = new Set(kept.flatMap((g) => g.ids))
  return [...kept, ...ids.filter((i) => !placed.has(i)).map((i): Group => ({ ids: [i], dir: 'side' }))]
}

/** `id` joins the group of `active` (the group's direction is the first split's); a full group, or none, leaves it standing alone. */
export function addSplit(groups: Group[], active: string, id: string, dir: Group['dir']): Group[] {
  const rest = groups.map((g) => ({ ...g, ids: g.ids.filter((i) => i !== id) })).filter((g) => g.ids.length)
  const at = rest.findIndex((g) => g.ids.includes(active))
  if (at < 0 || rest[at]!.ids.length >= MAX_PER_GROUP) return [...rest, { ids: [id], dir: 'side' }]
  return rest.map((g, i) => (i === at ? { ids: [...g.ids, id], dir: g.ids.length === 1 ? dir : g.dir } : g))
}

export const groupOf = (groups: Group[], id: string): Group | undefined => groups.find((g) => g.ids.includes(id))
export const flat = (groups: Group[]): string[] => groups.flatMap((g) => g.ids)
export const groupLabel = (g: Group): 'Single' | 'Side by side' | 'Stacked' => (g.ids.length < 2 ? 'Single' : g.dir === 'side' ? 'Side by side' : 'Stacked')

/** The terminal `step` away from `from` in list order, wrapping; `from` when there is nowhere to go. */
export function cycle(order: string[], from: string, step: 1 | -1): string {
  const at = order.indexOf(from)
  return at < 0 || order.length < 2 ? from : order[(at + step + order.length) % order.length]!
}

/** The text of a terminal's tab and list row: the command in front, else its name. */
export const shellLabel = (s: { title: string; running?: string }): string => s.running || s.title
