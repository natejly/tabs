import type { PlanItem, PlanState, PlanStatus } from '@boathouse/protocol'
import { stepsFrom } from '../checkpoint.js'

/** How many independent ready todos run at once. */
export const PLAN_PARALLEL_CAP = 3
const MAX_PLAN_ITEMS = 50
const STATUSES: PlanStatus[] = ['pending', 'in_progress', 'completed', 'cancelled', 'failed']
const OPEN = new Set<PlanStatus>(['pending', 'in_progress', 'completed'])

export interface PlanTodo {
  id: string
  content: string
  status: PlanStatus
  dependsOn: string[]
  state: PlanState
  reason?: string
  blockedBy?: string
  result?: string
}

export interface PlanResult {
  todos: PlanTodo[]
  /** Pending items whose deps are done but the parallel cap is full, list order. */
  ready: string[]
  /** Items moved to in_progress this call, list order. */
  started: string[]
}

interface Draft {
  id: string
  content: string
  status: PlanStatus
  dependsOn: string[]
  reason?: string
  result?: string
}

function fail(msg: string): never {
  throw new Error(`todo_write failed because ${msg}`)
}

function parse(raw: unknown): Draft[] {
  if (!Array.isArray(raw)) fail(`"todos" must be a list of at most ${MAX_PLAN_ITEMS} items. Send the full list again.`)
  if (raw.length > MAX_PLAN_ITEMS) fail(`"todos" must be a list of at most ${MAX_PLAN_ITEMS} items. Send the full list again.`)
  const items: PlanItem[] = raw.map((x, n) => {
    const o = (x ?? {}) as Record<string, unknown>
    const content = typeof o.content === 'string' ? o.content.trim().slice(0, 300) : ''
    if (!content || !STATUSES.includes(o.status as PlanStatus)) fail(`item ${n + 1} needs a "content" and a status of ${STATUSES.join(', ')}. Fix it and send the full list again.`)
    const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 40) : undefined
    if (o.dependsOn !== undefined && (!Array.isArray(o.dependsOn) || o.dependsOn.some((d) => typeof d !== 'string'))) {
      fail(`item ${n + 1} dependsOn must be a list of ids. Fix it and send the full list again.`)
    }
    const dependsOn = Array.isArray(o.dependsOn)
      ? [...new Set(o.dependsOn.map((d) => d.trim()).filter(Boolean))]
      : undefined
    const reason = typeof o.reason === 'string' ? o.reason.trim().slice(0, 300) : ''
    const result = typeof o.result === 'string' ? o.result.trim().slice(0, 500) : ''
    return {
      content, status: o.status as PlanStatus,
      ...(id ? { id } : {}),
      ...(dependsOn ? { dependsOn } : {}),
      ...(reason ? { reason } : {}),
      ...(result ? { result } : {}),
    }
  })
  // A list with no dependsOn is a chain. An explicit dependsOn, even [], is a DAG.
  const steps = stepsFrom(items)
  const drafts: Draft[] = steps.map((s, i) => ({ ...s, ...(items[i]?.reason ? { reason: items[i]!.reason } : {}) }))
  const ids = new Set<string>()
  for (const d of drafts) {
    if (ids.has(d.id)) fail(`id "${d.id}" is used more than once. Fix it and send the full list again.`)
    ids.add(d.id)
  }
  for (const d of drafts) for (const dep of d.dependsOn) if (!ids.has(dep)) fail(`"${d.id}" depends on unknown id "${dep}". Fix it and send the full list again.`)
  return drafts
}

function kidsOf(drafts: Draft[]): Map<string, string[]> {
  const kids = new Map(drafts.map((d) => [d.id, [] as string[]]))
  for (const d of drafts) for (const dep of d.dependsOn) kids.get(dep)!.push(d.id)
  return kids
}

/** One cycle, dependency direction, or null. */
function cycle(drafts: Draft[]): string[] | null {
  const byId = new Map(drafts.map((d) => [d.id, d]))
  const color = new Map<string, 0 | 1 | 2>()
  const stack: string[] = []
  const dfs = (id: string): string[] | null => {
    color.set(id, 1)
    stack.push(id)
    for (const dep of byId.get(id)!.dependsOn) {
      if (color.get(dep) === 1) return [...stack.slice(stack.indexOf(dep)), dep]
      if ((color.get(dep) ?? 0) === 0) { const hit = dfs(dep); if (hit) return hit }
    }
    stack.pop()
    color.set(id, 2)
    return null
  }
  for (const d of drafts) if ((color.get(d.id) ?? 0) === 0) { const hit = dfs(d.id); if (hit) return hit }
  return null
}

/** List-order Kahn. Throws on a cycle. */
function topo(drafts: Draft[]): string[] {
  const index = new Map(drafts.map((d, i) => [d.id, i]))
  const kids = kidsOf(drafts)
  for (const vs of kids.values()) vs.sort((a, b) => index.get(a)! - index.get(b)!)
  const indeg = new Map(drafts.map((d) => [d.id, d.dependsOn.length]))
  const q = drafts.filter((d) => indeg.get(d.id) === 0).map((d) => d.id)
  const out: string[] = []
  while (q.length) {
    const id = q.shift()!
    out.push(id)
    const born: string[] = []
    for (const c of kids.get(id)!) {
      indeg.set(c, indeg.get(c)! - 1)
      if (indeg.get(c) === 0) born.push(c)
    }
    q.push(...born)
    q.sort((a, b) => index.get(a)! - index.get(b)!)
  }
  if (out.length !== drafts.length) {
    const c = cycle(drafts)
    fail(`the dependsOn graph has a cycle${c ? `: ${c.join(' → ')}` : ''}. Fix it and send the full list again.`)
  }
  return out
}

/** Transitive dependents of `roots`, including a root that is also downstream of another root. */
function downstream(drafts: Draft[], roots: Set<string>): string[] {
  const kids = kidsOf(drafts)
  const out: string[] = []
  const seen = new Set<string>()
  const q = [...roots]
  while (q.length) {
    const id = q.shift()!
    for (const c of kids.get(id) ?? []) {
      if (seen.has(c)) continue
      seen.add(c)
      out.push(c)
      q.push(c)
    }
  }
  return out
}

/** Validate the graph and apply transitions. Does not mutate `prev`. */
export function applyPlan(raw: unknown, prev?: PlanItem[]): PlanResult {
  const drafts = parse(raw)
  const index = new Map(drafts.map((d, i) => [d.id, i]))
  const byId = new Map(drafts.map((d) => [d.id, d]))
  const prevBy = new Map((prev ?? []).map((t, i) => [t.id ?? String(i + 1), t]))
  const status = new Map(drafts.map((d) => [d.id, d.status]))
  const retried = new Set(drafts.filter((d) => {
    const p = prevBy.get(d.id)
    return !!p && (p.status === 'failed' || p.status === 'cancelled') && OPEN.has(d.status)
  }).map((d) => d.id))
  for (const id of downstream(drafts, retried)) status.set(id, 'pending')

  const met = (dep: string) => status.get(dep) === 'completed' || status.get(dep) === 'cancelled'
  const blockedBy = new Map<string, string>()
  const reason = new Map<string, string>()
  const byIndex = (a: string, b: string) => index.get(a)! - index.get(b)!
  for (const id of topo(drafts)) {
    const blockers = byId.get(id)!.dependsOn.filter((dep) => status.get(dep) === 'failed').sort(byIndex) // a cancelled step is skipped, not failed: what waits on it can go
    if (blockers.length) {
      const b = blockers[0]!
      status.set(id, 'failed')
      blockedBy.set(id, b)
      reason.set(id, `failed because ${b} (${status.get(b)})`)
    } else if (status.get(id) === 'failed' && byId.get(id)!.reason) reason.set(id, byId.get(id)!.reason!)
  }

  for (const d of drafts) {
    if (status.get(d.id) !== 'in_progress') continue
    const unmet = d.dependsOn.filter((dep) => !met(dep)).sort(byIndex)
    if (unmet.length) fail(`"${d.id}" can be in_progress only when ${unmet.join(', ')} ${unmet.length === 1 ? 'is' : 'are'} completed. Fix it and send the full list again.`)
  }
  if (drafts.filter((d) => status.get(d.id) === 'in_progress').length > PLAN_PARALLEL_CAP) {
    fail(`at most ${PLAN_PARALLEL_CAP} items can be in_progress at once. Fix it and send the full list again.`)
  }

  const started: string[] = []
  let slots = PLAN_PARALLEL_CAP - drafts.filter((d) => status.get(d.id) === 'in_progress').length
  for (const d of drafts) {
    if (slots <= 0) break
    if (status.get(d.id) !== 'pending') continue
    if (!d.dependsOn.every(met)) continue
    status.set(d.id, 'in_progress')
    started.push(d.id)
    slots--
  }

  const todos: PlanTodo[] = drafts.map((d) => {
    const st = status.get(d.id)!
    let state: PlanState = st === 'pending' ? 'ready' : st
    let why = reason.get(d.id)
    if (st === 'pending') {
      const waiting = d.dependsOn.filter((dep) => !met(dep)).sort(byIndex)
      if (waiting.length) { state = 'waiting'; why = `waiting on ${waiting.join(', ')}` }
      else state = 'ready'
    }
    const bb = blockedBy.get(d.id)
    return { id: d.id, content: d.content, status: st, dependsOn: d.dependsOn, state, ...(why ? { reason: why } : {}), ...(bb ? { blockedBy: bb } : {}), ...(d.result ? { result: d.result } : {}) }
  })
  return { todos, ready: todos.filter((t) => t.state === 'ready').map((t) => t.id), started }
}

export function formatPlan(r: PlanResult): string {
  const done = r.todos.filter((t) => t.status === 'completed').length
  const running = r.todos.filter((t) => t.status === 'in_progress').length
  const lines = [`Plan updated: ${done}/${r.todos.length} done. Running ${running}/${PLAN_PARALLEL_CAP} in parallel.`]
  for (const t of r.todos) {
    const deps = t.dependsOn.length ? ` dependsOn ${t.dependsOn.join(',')}` : ''
    lines.push(`${t.id} [${t.state}] ${t.content}${deps}${t.reason ? ` (${t.reason})` : ''}`)
  }
  if (r.ready.length) lines.push(`Ready: ${r.ready.join(', ')}`)
  if (r.started.length) lines.push(`Started: ${r.started.join(', ')}`)
  return lines.join('\n')
}
