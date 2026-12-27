import { createHash } from 'node:crypto'
import type { TurnState } from '../../tools/types.js'

/**
 * Step feedback for the computer tool: what changed after each action, whether the model's stated expectation still needs checking,
 * stall detection (the same action with no visible change), and a done check that needs on-screen evidence. State is per turn.
 */
export interface Observation { title: string; url: string; focus: string; elements: string[]; shot: string; dialog: string }
export const MAX_RETRIES = 3
const MAX_LIST = 6

interface StepState { last?: Observation; lastKey?: string; repeats: number; misses: number }
const steps = new WeakMap<TurnState, StepState>()
const of = (t: TurnState): StepState => { let s = steps.get(t); if (!s) steps.set(t, (s = { repeats: 0, misses: 0 })); return s }

export const sig = (b64: string): string => createHash('sha1').update(b64).digest('hex').slice(0, 12)

/** Page-map element lines without their [n] numbers, so a renumbered but unchanged element is not "new". */
export const elementLines = (map: string): string[] => map.split('\n').map((l) => /^\s*\[\d+\]\s*(.+)$/.exec(l)?.[1]?.trim()).filter((l): l is string => !!l)

const short = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Short plain diff between two observations. '' when nothing visible changed. */
export function diffObs(a: Observation | undefined, b: Observation): string {
  if (!a) return ''
  const out: string[] = []
  if (a.url !== b.url) out.push(`URL: ${short(a.url) || '(none)'} → ${short(b.url) || '(none)'}`)
  if (a.title !== b.title) out.push(`Title: "${short(a.title)}" → "${short(b.title)}"`)
  if (a.focus !== b.focus) out.push(`Focus: ${short(a.focus) || '(none)'} → ${short(b.focus) || '(none)'}`)
  const was = new Set(a.elements), now = new Set(b.elements)
  const added = b.elements.filter((e) => !was.has(e)), removed = a.elements.filter((e) => !now.has(e))
  const list = (xs: string[]) => xs.slice(0, MAX_LIST).map((x) => short(x, 60)).join('; ') + (xs.length > MAX_LIST ? `; +${xs.length - MAX_LIST} more` : '')
  if (added.length) out.push(`New: ${list(added)}`)
  if (removed.length) out.push(`Gone: ${list(removed)}`)
  if (b.dialog && b.dialog !== a.dialog) out.push(`Dialog/error: ${short(b.dialog, 160)}`)
  if (!out.length && a.shot !== b.shot) out.push('The screen changed (no page-map difference).')
  return out.join('\n')
}

const changed = (a: Observation | undefined, b: Observation) => !a || diffObs(a, b) !== ''

/** Feedback text appended to an acting action's result. `key` identifies the action (name + target + text). */
export function stepFeedback(turn: TurnState, key: string, obs: Observation, expect?: string): string {
  const s = of(turn)
  const prev = s.last
  const moved = changed(prev, obs)
  s.repeats = s.lastKey === key && !moved ? s.repeats + 1 : 0
  s.lastKey = key
  s.last = obs
  const lines: string[] = []
  lines.push(prev ? (moved ? `What changed:\n${diffObs(prev, obs)}` : 'What changed: nothing visible.') : '')
  if (expect) {
    lines.push(`You expected: "${short(expect, 200)}". Check it against this screenshot and page map before the next step. If it does not match, say so and retry once or try a different way (max ${MAX_RETRIES} tries per step).`)
    if (!moved && prev) s.misses++
    else s.misses = 0
  } else lines.push('Before your next action, state its expected result in "expect".')
  if (s.repeats >= 1) lines.push(`STALLED: the same action ran ${s.repeats + 1} times with no change. Do not repeat it: try a different element, a keyboard route, scrolling, or navigating directly.`)
  if (s.misses >= MAX_RETRIES || s.repeats >= MAX_RETRIES) lines.push('Retry limit reached for this step. Stop this approach and either use a clearly different one or tell the owner the specific blocker (what is on screen and why it fails).')
  return lines.filter(Boolean).join('\n')
}

/** Records an observation from a plain screenshot (no action), so the next action's diff starts from what the model saw. */
export function observe(turn: TurnState, obs: Observation): void { of(turn).last = obs }

/** The fingerprint of the screen the turn's latest element list was read from; undefined before the first look. */
export const lastShot = (turn: TurnState): string | undefined => of(turn).last?.shot

/** Done check: the stated evidence must be visible in the latest observation (URL, title, page map or a dialog). */
export function checkDone(turn: TurnState, evidence: string, latest: Observation, mapText: string): { ok: boolean; message: string } {
  const e = evidence.trim().toLowerCase()
  if (e.length < 3) return { ok: false, message: 'Not done: "evidence" must quote text that is on screen now (a confirmation message, the target page title or URL).' }
  const hay = [latest.url, latest.title, latest.dialog, mapText].join('\n').toLowerCase()
  if (hay.includes(e)) { steps.delete(turn); return { ok: true, message: `Confirmed: "${short(evidence, 120)}" is on screen. You may report the task as done.` } }
  return { ok: false, message: `Not done: "${short(evidence, 120)}" is not on the screen now (checked the URL, title and page map). Keep going toward the goal, or tell the owner the specific blocker. Do not say the task is finished.` }
}
