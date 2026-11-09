export interface DiffHunk { t: ' ' | '+' | '-' | '...'; text: string }
export interface DocDiff { version: number; prev: number; author: string; by?: string; createdAt: number; prevMissing?: boolean; hunks: DiffHunk[]; truncated: boolean }
export interface RevRow { version: number; author: string; by?: string }

/** Agent revisions newest first, the stops of the Prev/Next walk. */
export const agentSteps = (rows: RevRow[]): number[] => rows.filter((r) => r.author === 'agent').map((r) => r.version)
/** The revision a step from `cur` lands on (dir -1 = older, +1 = newer); stays put at the ends. */
export function stepFrom(steps: number[], cur: number | null, dir: -1 | 1): number | null {
  if (!steps.length) return null
  const i = cur === null ? -1 : steps.indexOf(cur)
  if (i < 0) return steps[0]!
  return steps[Math.min(steps.length - 1, Math.max(0, i - dir))]!
}
/** First `max` lines of a diff, keeping a hidden count. */
export const capHunks = (h: DiffHunk[], max: number): { shown: DiffHunk[]; hidden: number } => ({ shown: h.slice(0, max), hidden: Math.max(0, h.length - max) })
/** The gutter mark; colour alone never carries add/remove. */
export const mark = (t: DiffHunk['t']): string => (t === '...' ? '⋯' : t === ' ' ? '' : t)
/** Header for a revision row: who and what. */
export const revLabel = (r: RevRow): string => (r.author === 'agent' ? r.by ?? 'The Bot' : r.author === 'owner' ? 'You' : r.author)
