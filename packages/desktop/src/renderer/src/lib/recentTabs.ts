// The recent-tab switcher's model (components/RecentSwitcher.tsx): tabs by last visit, the list a hold shows, and which row a press lands on. Pure.
export const RECENT_MAX = 10

/** The visit history after `id` was shown: it leads, earlier visits follow (no repeats), capped so it never grows with every tab ever opened. */
export const visit = (visits: readonly string[], id: string, cap = 64): string[] => [id, ...visits.filter((v) => v !== id)].slice(0, cap)

/** The tabs the switcher lists: visited ones that still exist, newest first, then the rest in strip order, at most RECENT_MAX. The first is the tab you are on. */
export const recentList = (visits: readonly string[], ids: readonly string[], max = RECENT_MAX): string[] => {
  const live = new Set(ids)
  const seen = visits.filter((v) => live.has(v))
  return [...seen, ...ids.filter((id) => !seen.includes(id))].slice(0, max)
}

/** The row a press lands on. Opening starts one step from the current tab (row 0): forward is row 1, backward the last. Later presses wrap. */
export const stepRecent = (n: number, sel: number | null, dir: 1 | -1): number => (n < 2 ? 0 : sel === null ? (dir === 1 ? 1 : n - 1) : (sel + dir + n) % n)

/** Tab search (⌘⇧A in a web tab): the tabs whose title or address holds every typed word, in strip order. `addr` is a tab's address when it has one. */
export const searchTabs = <T extends { title: string }>(tabs: readonly T[], q: string, addr: (t: T) => string = () => ''): T[] => {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean)
  return tabs.filter((t) => { const h = `${t.title} ${addr(t)}`.toLowerCase(); return w.every((x) => h.includes(x)) })
}
