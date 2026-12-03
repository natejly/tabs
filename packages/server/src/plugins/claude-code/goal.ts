import type { CodeGoal } from '@boathouse/protocol'
import type { Rec } from './store.js'

/** Goal text as plain words: bidi and zero-width marks, controls and runs of space are gone, at most 1000 characters. Empty means no goal. */
export const cleanGoal = (t: string): string => t.replace(/[\u0000-\u001f\u007f­​-‏‪-‮⁠-⁯﻿]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000)

/** A Bot's prompt is words. A leading `/command` (`/goal`, `/compact`) would act on the engine itself, which only the owner may do from the tab; `/etc/hosts` is a path, not a command. */
export const commandRefusal = (text: string): string | undefined => (/^\s*\/[a-z][\w-]*(\s|$)/i.test(text) ? 'a message to a coding session is plain words, not a / command. Say what you want in a sentence; only the owner sets a goal.' : undefined)

/** A goal the engine does not hold itself (any engine without a native goal) rides the front of every turn's first message, so a long session cannot forget it. */
export const pinnedGoal = (s: Pick<Rec, 'goal'>, text: string): string =>
  s.goal && !s.goal.native ? `[Session goal, set by the owner: ${cleanGoal(s.goal.text)}. Keep working toward it; say when it is met.]\n\n${text}` : text

/** Claude Code's `active_goal` message: the pin follows the agent (iteration count, last reason; null = it was met or cleared). Returns true when the record changed. */
export function syncGoal(s: Pick<Rec, 'goal'>, v: { condition: string; iterations: number; last_reason?: string } | null): boolean {
  if (!v) { if (!s.goal) return false; delete s.goal; return true }
  const g: CodeGoal = { text: cleanGoal(v.condition), native: true, setAt: s.goal?.setAt ?? Date.now(), ...(s.goal?.by ? { by: s.goal.by } : {}), status: 'active', iterations: v.iterations, ...(v.last_reason ? { reason: cleanGoal(v.last_reason).slice(0, 300) } : {}) }
  s.goal = g
  return true
}

/** Codex's `thread/goal/updated` as the pin: undefined when the goal is done. The report carries no origin, so one that differs from what the owner set is the agent's own rewrite. */
export function goalFromCodex(prev: CodeGoal | undefined, g: { objective?: string; status?: string } | undefined): CodeGoal | undefined {
  if (!g?.objective || g.status === 'complete') return undefined
  const text = cleanGoal(String(g.objective))
  const by = prev && prev.text === text ? prev.by : 'agent'
  return { text, native: true, setAt: prev?.setAt ?? Date.now(), ...(by ? { by } : {}), ...(g.status ? { status: g.status } : {}) }
}

/**
 * A message that carries a goal change is marked here by the code that built it (setGoal), never recognised by its words: text that merely starts with `/goal`
 * (a Bot's message, a file's content) is only text. The marked message object travels through the engine's prompt stream unchanged.
 */
const marks = new WeakMap<object, { text: string | null }>()
export const markGoal = <T extends object>(m: T, text: string | null): T => (marks.set(m, { text }), m)
export const goalOf = (m: object): { text: string | null } | undefined => marks.get(m)

/** A goal change's idempotency key: every change gets one id when the owner makes it, and the id travels with the queued message (`HeldMsg.goal`, `Extra.goal`). */
export interface GoalChange { id: string; text: string | null }
const SENT_KEEP = 32
export const goalDelivered = (s: Pick<Rec, 'goalSent'>, id: string): boolean => !!s.goalSent?.includes(id)
/** Claim the right to hand this goal change to the engine: true once per id, false for every later attempt (a queued message met again after a restart, resume, move or adopt). The caller saves the record. */
export function claimGoal(s: Pick<Rec, 'goalSent'>, id: string): boolean {
  if (goalDelivered(s, id)) return false
  const l = (s.goalSent ??= [])
  l.push(id)
  if (l.length > SENT_KEEP) l.splice(0, l.length - SENT_KEEP)
  return true
}
/** The line the engine gets for a goal change. */
export const goalLine = (text: string | null): string => (text === null ? '/goal clear' : `/goal ${text}`)
