// Small pure helpers for the crew view and the Bench (unit-tested).

/** "Planner is thinking…", "Planner and Coder are thinking…", "A, B and C are thinking…"; null when nobody is. */
export function thinkingLine(names: string[]): string | null {
  const n = names.filter(Boolean)
  if (n.length === 0) return null
  if (n.length === 1) return `${n[0]} is thinking…`
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]} are thinking…`
}

/** A Bot's role line: the first non-empty line of its instructions, trimmed and shortened. */
export function roleLine(instructions: string | undefined, max = 100): string {
  const line = (instructions ?? '').split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

const DAY = 86_400_000
/** Whole days since the Bot was last used (created counts as used). */
export const unusedDays = (a: { lastActiveAt?: number; createdAt?: number }, now: number): number =>
  Math.max(0, Math.floor((now - Math.max(a.lastActiveAt ?? 0, a.createdAt ?? 0)) / DAY))

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The Archive confirm: names the routines that will stop. */
export function archiveSummary(routineNames: string[]): string {
  return routineNames.length ? `These routines will stop: ${routineNames.join(', ')}.` : 'No routines will stop.'
}
