/** Which computer a new coding session runs on when nobody named one. */
export interface PlacementComputer { /** A CodeMachine id. */ id: string; /** Sessions at work there at once; missing = no limit. */ max?: number; /** Only when the owner picks it by hand. */ never?: true }
/** Days are 0 (Sunday) to 6; times are HH:MM on the server's clock. `to` at or before `from` runs into the next day. */
export interface PlacementHours { days: number[]; from: string; to: string }
export interface PlacementProfile {
  id: string
  name: string
  /** `order`: the first computer in the list with room. `spread`: the least busy one with room. */
  pick: 'order' | 'spread'
  /** Highest priority first. A computer not listed comes after these, with no limit. */
  computers: PlacementComputer[]
  /** When it takes over by itself; missing = the profile for the rest of the time. */
  hours?: PlacementHours
}
export interface CodePlacement { on: boolean; /** `auto` = by the clock, else a profile id. */ active: string; profiles: PlacementProfile[] }

export const PLACEMENT_LIMITS = { profiles: 12, computers: 100, max: 50 } as const
export const DEFAULT_PLACEMENT: CodePlacement = { on: false, active: 'auto', profiles: [{ id: 'default', name: 'Everyday', pick: 'order', computers: [] }] }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export function placementProblem(p: CodePlacement): string | undefined {
  if (!p.profiles.some((x) => !x.hours)) return 'Keep one profile without hours, for the rest of the time.'
  if (new Set(p.profiles.map((x) => x.id)).size !== p.profiles.length) return 'Two profiles have the same id.'
  if (p.active !== 'auto' && !p.profiles.some((x) => x.id === p.active)) return 'The chosen profile no longer exists.'
  for (const x of p.profiles) {
    if (!x.name.trim()) return 'Give every profile a name.'
    if (new Set(x.computers.map((c) => c.id)).size !== x.computers.length) return `"${x.name}" lists a computer twice.`
    if (x.hours && (!x.hours.days.length || !TIME.test(x.hours.from) || !TIME.test(x.hours.to))) return `Pick the days and times for "${x.name}".`
  }
  return undefined
}

export function inHours(h: PlacementHours, at: Date): boolean {
  const t = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`, day = at.getDay()
  if (h.from < h.to) return h.days.includes(day) && t >= h.from && t < h.to
  return (h.days.includes(day) && t >= h.from) || (h.days.includes((day + 6) % 7) && t < h.to)
}

export function activeProfile(p: CodePlacement, at: Date): PlacementProfile {
  return (p.active !== 'auto' ? p.profiles.find((x) => x.id === p.active) : undefined) ?? p.profiles.find((x) => x.hours && inHours(x.hours, at)) ?? p.profiles.find((x) => !x.hours) ?? DEFAULT_PLACEMENT.profiles[0]!
}

export interface PlacementCandidate { id: string; /** Sessions at work there, and starts on their way. */ running: number; /** CPU use 0 to 1 and free memory in percent; missing = not known. */ load?: { cpu: number; memFreePct: number } }
export const OVERLOAD = { cpu: 0.95, memFreePct: 5 } as const

/** The computer to use. `full`: every one that may be used is at its limit. Neither: none may be used by itself. */
export function choosePlacement(profile: PlacementProfile, cands: readonly PlacementCandidate[]): { id?: string; full?: true } {
  const rank = (id: string): number => { const i = profile.computers.findIndex((c) => c.id === id); return i < 0 ? profile.computers.length : i }
  const rule = (id: string) => profile.computers.find((c) => c.id === id)
  const allowed = cands.filter((c) => !rule(c.id)?.never).sort((a, b) => rank(a.id) - rank(b.id))
  if (!allowed.length) return {}
  const room = allowed.filter((c) => c.running < (rule(c.id)?.max ?? Infinity))
  if (!room.length) return { full: true }
  const calm = room.filter((c) => !c.load || (c.load.cpu < OVERLOAD.cpu && c.load.memFreePct > OVERLOAD.memFreePct))
  const from = calm.length ? calm : room // all overloaded: the order still decides, rather than nothing starting
  if (profile.pick === 'order') return { id: from[0]!.id }
  // Shared with what already runs there: a load report is up to a poll old, so several starts in a row would all see the same idle computer.
  const score = (c: PlacementCandidate): number => (c.load ? (1 - Math.min(1, c.load.cpu)) * (c.load.memFreePct / 100) : 0.25) / (1 + c.running)
  return { id: from.reduce((best, c) => (score(c) > score(best) ? c : best)).id }
}
