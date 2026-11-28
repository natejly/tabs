import { MISSION_LIMITS, MISSION_STEP_EFFECTS, type Crew, type MissionStep, type StepEffect } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

const clip = (s: unknown, n: number): string => (typeof s === 'string' ? s.trim() : '').slice(0, n)

/** A crew member by exact name (any case) or id. The error lists the valid names, as the Bot reads it. */
export function assignee(ctx: Ctx, crew: Crew, who: string): string {
  const lc = who.trim().toLowerCase()
  const members = crew.memberIds.flatMap((id) => { const a = ctx.agents.get(id); return a ? [a] : [] })
  const hit = members.find((a) => a.id === who || a.name.toLowerCase() === lc)
  if (!hit) throw new Error(`"${who}" is not in this crew. Assign steps only to: ${members.map((a) => a.name).join(', ')}.`)
  return hit.id
}

/** Every rule a plan must hold, whoever wrote it. Throws a plain message. `members` are the crew's Bot ids. */
export function checkSteps(steps: MissionStep[], members: string[], max = MISSION_LIMITS.steps): void {
  if (!steps.length) throw new Error('A plan needs at least one step.')
  if (steps.filter((s) => s.status !== 'done').length > max) throw new Error(`At most ${max} steps.`)
  const ids = new Set<string>()
  for (const s of steps) {
    if (!s.id || ids.has(s.id)) throw new Error('Step ids must be unique.')
    ids.add(s.id)
    if (!s.title.trim() || s.title.length > MISSION_LIMITS.stepTitle) throw new Error(`A step title must be 1 to ${MISSION_LIMITS.stepTitle} characters.`)
    if (!s.brief.trim() || s.brief.length > MISSION_LIMITS.brief) throw new Error(`The brief of "${s.title}" must be 1 to ${MISSION_LIMITS.brief} characters.`)
    if (!members.includes(s.assigneeId)) throw new Error(`"${s.title}" is assigned to someone who is not in the crew.`)
    if (s.effects.some((e) => !MISSION_STEP_EFFECTS.includes(e))) throw new Error(`"${s.title}" has an unknown effect.`)
  }
  for (const s of steps) for (const d of s.dependsOn) if (!ids.has(d) || d === s.id) throw new Error(`"${s.title}" depends on a step that does not exist.`)
  // Acyclic: peel steps whose dependencies are all peeled.
  const left = new Map(steps.map((s) => [s.id, new Set(s.dependsOn)]))
  for (let moved = true; left.size && moved;) {
    moved = false
    for (const [id, deps] of left) if ([...deps].every((d) => !left.has(d))) { left.delete(id); moved = true }
  }
  if (left.size) throw new Error('The steps depend on each other in a circle.')
}

/** A step the lead asked for: ids continue after `keep`, dependsOn takes ids or titles, review defaults on for effects and for final steps. */
/** `keep` are the steps the new ones may depend on; `existing` is the whole current plan, so ids are never reused. */
export function stepsFromTool(ctx: Ctx, crew: Crew, input: Record<string, unknown>, keep: MissionStep[], existing: MissionStep[] = keep): MissionStep[] {
  const raw = Array.isArray(input.steps) ? (input.steps as Record<string, unknown>[]) : []
  if (!raw.length) throw new Error('"steps" must list at least one step.')
  if (raw.length > MISSION_LIMITS.steps) throw new Error(`At most ${MISSION_LIMITS.steps} steps.`)
  const top = existing.reduce((n, s) => Math.max(n, Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0)), 0)
  const ids = raw.map((_, i) => `s${top + i + 1}`)
  const byTitle = new Map<string, string>()
  for (const s of keep) byTitle.set(s.title.trim().toLowerCase(), s.id)
  raw.forEach((r, i) => byTitle.set(clip(r.title, 200).toLowerCase(), ids[i]!))
  const known = new Set([...keep.map((s) => s.id), ...ids])
  const steps = raw.map((r, i): MissionStep => {
    const effects = (Array.isArray(r.effects) ? r.effects : []).filter((e): e is StepEffect => MISSION_STEP_EFFECTS.includes(e as StepEffect))
    const dependsOn = [...new Set((Array.isArray(r.dependsOn) ? r.dependsOn : []).map((d) => {
      const k = clip(d, 200)
      const id = known.has(k) ? k : byTitle.get(k.toLowerCase())
      if (!id) throw new Error(`"${clip(r.title, 80)}" depends on "${k}", which is not a step. Use a step title or id.`)
      return id
    }))]
    return { id: ids[i]!, title: clip(r.title, 200), brief: clip(r.brief, 5000), assigneeId: assignee(ctx, crew, clip(r.assignee, 100)), dependsOn, expect: clip(r.expect, MISSION_LIMITS.expect), review: effects.length > 0, effects, status: 'pending', attempts: 0 }
  })
  const all = [...keep, ...steps]
  const needed = new Set(all.flatMap((s) => s.dependsOn))
  for (const s of steps) if (!needed.has(s.id)) s.review = true // the final step(s)
  checkSteps(all, crew.memberIds)
  return steps
}

/** Pending (or waiting for a busy Bot) steps whose dependencies are all done. */
export const readySteps = (plan: MissionStep[]): MissionStep[] => plan.filter((s) => (s.status === 'pending' || s.status === 'waiting_bot') && s.dependsOn.every((d) => plan.find((x) => x.id === d)?.status === 'done'))
