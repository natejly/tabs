import type { CodeGoal } from '@boathouse/protocol'
import type { Rec } from './store.js'

/** A goal the engine does not hold itself (OpenCode, Cursor, other agents) rides the front of every turn's first message, so a long session cannot forget it. */
export const pinnedGoal = (s: Pick<Rec, 'goal'>, text: string): string =>
  s.goal && !s.goal.native ? `[Session goal, set by the owner: ${s.goal.text.replace(/\s+/g, ' ').slice(0, 1000)}. Keep working toward it; say when it is met.]\n\n${text}` : text

/** Claude Code's `active_goal` message: the pin follows the agent (iteration count, last reason; null = it was met or cleared). Returns true when the record changed. */
export function syncGoal(s: Pick<Rec, 'goal'>, v: { condition: string; iterations: number; last_reason?: string } | null): boolean {
  if (!v) { if (!s.goal) return false; delete s.goal; return true }
  const g: CodeGoal = { text: v.condition.slice(0, 1000), native: true, setAt: s.goal?.setAt ?? Date.now(), status: 'active', iterations: v.iterations, ...(v.last_reason ? { reason: v.last_reason.slice(0, 300) } : {}) }
  s.goal = g
  return true
}
