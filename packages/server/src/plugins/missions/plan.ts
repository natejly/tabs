import { isElevatedMode, MISSION_LIMITS, MISSION_RETURN_TYPES, MISSION_STEP_EFFECTS, MISSION_STEP_MODES, type Crew, type MissionStep, type StepEffect, type StepMode, type StepReturnType } from '@boathouse/protocol'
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

const RETURN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/
const REF_OK = /^(?!-)[\w./-]{1,120}$/
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/

/** The lead writes returns as "name:type" strings (a strict tool takes no free-form objects). */
export function parseReturns(raw: unknown): { name: string; type: StepReturnType }[] {
  return (Array.isArray(raw) ? raw : []).map((x) => {
    const [name = '', type = 'string'] = clip(x, 80).split(':').map((p) => p.trim())
    return { name, type: type as StepReturnType }
  })
}

/** Checks a Bot's returned JSON against the step's contract; throws a message the Bot reads and retries on. */
export function checkValues(returns: { name: string; type: StepReturnType }[], raw: unknown): Record<string, string | number | boolean> {
  if (!returns.length) return {}
  let v: unknown = raw
  if (typeof raw === 'string') { try { v = JSON.parse(raw) } catch { throw new Error('"values" must be a JSON object, e.g. {"count": 3}.') } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('"values" must be a JSON object.')
  const o = v as Record<string, unknown>, out: Record<string, string | number | boolean> = {}
  for (const r of returns) {
    if (typeof o[r.name] !== r.type || (r.type === 'number' && !Number.isFinite(o[r.name]))) throw new Error(`"values.${r.name}" must be a ${r.type}. This step returns: ${returns.map((x) => `${x.name}:${x.type}`).join(', ')}.`)
    out[r.name] = typeof o[r.name] === 'string' ? (o[r.name] as string).slice(0, 2000) : (o[r.name] as number | boolean)
  }
  return out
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
    const names = new Set<string>()
    for (const r of s.returns ?? []) {
      if (!RETURN_NAME.test(r.name) || names.has(r.name)) throw new Error(`"${s.title}" has a bad or repeated return name "${r.name}".`)
      if (!MISSION_RETURN_TYPES.includes(r.type)) throw new Error(`"${s.title}" returns "${r.name}" with an unknown type.`)
      names.add(r.name)
    }
    if (s.mode && !MISSION_STEP_MODES.includes(s.mode)) throw new Error(`"${s.title}" has an unknown mode.`)
    if (s.modeRequest !== undefined && !isElevatedMode(s.modeRequest)) throw new Error(`"${s.title}" asks for an unknown mode.`)
    if ((s.mode === 'auto_accept_edits' || s.modeRequest === 'auto_accept_edits') && !s.workspace) throw new Error(`"${s.title}" auto-accepts edits, so it needs a workspace: the directory whose files may be edited without asking.`)
    if (s.environment && s.environment.length > 100) throw new Error(`The environment of "${s.title}" is too long.`)
    if (s.issue && !/^https:\/\/\S{1,380}$/.test(s.issue)) throw new Error(`The issue of "${s.title}" must be an https address.`)
    if (s.workspace && (s.workspace.length > 300 || !/^(\/|~\/)/.test(s.workspace))) throw new Error(`The workspace of "${s.title}" must be an absolute path.`)
    if (s.baseRef && (!s.workspace || !REF_OK.test(s.baseRef))) throw new Error(`"${s.title}" needs a workspace and a plain git ref (a branch name) to make a worktree.`)
    if (s.timeoutMin !== undefined && !(s.timeoutMin >= 1 && s.timeoutMin <= 1440)) throw new Error(`The time limit of "${s.title}" must be 1 to 1440 minutes.`)
    if (s.waitMerged && !PR_URL.test(s.waitMerged.url)) throw new Error(`"${s.title}" waits for something that is not a GitHub pull request URL.`)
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

/** A Bot never sets an elevated mode: it can only ask, and the owner decides on the plan card. */
export const grantRequests = (steps: MissionStep[], grant: boolean): MissionStep[] =>
  steps.map((s) => { if (!s.modeRequest) return s; const { modeRequest, ...rest } = s; return grant ? { ...rest, mode: modeRequest } : rest })

const extras = (r: Record<string, unknown>): Partial<MissionStep> => {
  const returns = parseReturns(r.returns), workspace = clip(r.workspace, 300), url = clip(r.waitForPr, 300), baseRef = clip(r.baseRef, 120), model = clip(r.model, 100)
  const environment = clip(r.environment, 100), issue = clip(r.issue, 400)
  const mins = typeof r.timeoutMinutes === 'number' && r.timeoutMinutes >= 1 ? Math.min(1440, Math.round(r.timeoutMinutes)) : 0
  return {
    ...(returns.length ? { returns } : {}), ...(workspace ? { workspace } : {}), ...(r.mode === 'read_only' ? { mode: 'read_only' as StepMode } : {}), ...(isElevatedMode(r.mode) ? { modeRequest: r.mode } : {}), ...(environment ? { environment } : {}), ...(issue ? { issue } : {}),
    ...(url ? { waitMerged: { url, ...(r.waitUntil === 'checks' ? { until: 'checks' as const } : {}) } } : {}),
    ...(workspace && baseRef ? { baseRef } : {}), ...(model ? { model } : {}), ...(mins ? { timeoutMin: mins } : {}),
  }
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
    return { id: ids[i]!, title: clip(r.title, 200), brief: clip(r.brief, 5000), assigneeId: assignee(ctx, crew, clip(r.assignee, 100)), dependsOn, expect: clip(r.expect, MISSION_LIMITS.expect), review: effects.length > 0, effects, status: 'pending', attempts: 0, ...extras(r) }
  })
  const all = [...keep, ...steps]
  const needed = new Set(all.flatMap((s) => s.dependsOn))
  for (const s of steps) if (!needed.has(s.id)) s.review = true // the final step(s)
  checkSteps(all, crew.memberIds)
  return steps
}

/** Pending (or waiting for a busy Bot) steps whose dependencies are all done. */
export const readySteps = (plan: MissionStep[]): MissionStep[] => plan.filter((s) => (s.status === 'pending' || s.status === 'waiting_bot') && s.dependsOn.every((d) => plan.find((x) => x.id === d)?.status === 'done'))
