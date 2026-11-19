import type { CodeGoal } from '@boathouse/protocol'
import type { Rec } from './store.js'

/** Goal text as plain words: bidi and zero-width marks, controls and runs of space are gone, at most 1000 characters. Empty means no goal. */
export const cleanGoal = (t: string): string => t.replace(/[\u0000-\u001f\u007f­​-‏‪-‮⁠-⁯﻿]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000)

/** A goal the engine does not hold itself (OpenCode, Cursor, other agents) rides the front of every turn's first message, so a long session cannot forget it. */
export const pinnedGoal = (s: Pick<Rec, 'goal'>, text: string): string =>
  s.goal && !s.goal.native ? `[Session goal, set by the owner: ${cleanGoal(s.goal.text)}. Keep working toward it; say when it is met.]\n\n${text}` : text

/** Claude Code's `active_goal` message: the pin follows the agent (iteration count, last reason; null = it was met or cleared). Returns true when the record changed. */
export function syncGoal(s: Pick<Rec, 'goal'>, v: { condition: string; iterations: number; last_reason?: string } | null): boolean {
  if (!v) { if (!s.goal) return false; delete s.goal; return true }
  const g: CodeGoal = { text: cleanGoal(v.condition), native: true, setAt: s.goal?.setAt ?? Date.now(), ...(s.goal?.by ? { by: s.goal.by } : {}), status: 'active', iterations: v.iterations, ...(v.last_reason ? { reason: cleanGoal(v.last_reason).slice(0, 300) } : {}) }
  s.goal = g
  return true
}

/**
 * A message that carries a goal change is marked here by the code that built it (setGoal), never recognised by its words: text that merely starts with `/goal`
 * (a Bot's message, a file's content) is only text. The marked message object travels through the engine's prompt stream unchanged.
 */
const marks = new WeakMap<object, { text: string | null }>()
export const markGoal = <T extends object>(m: T, text: string | null): T => (marks.set(m, { text }), m)
export const goalOf = (m: object): { text: string | null } | undefined => marks.get(m)
