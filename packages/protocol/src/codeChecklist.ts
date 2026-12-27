import type { CodeEvent } from './index.js'

/** One checklist item of a coding session, in Claude's TodoWrite shape (Codex and ACP plans are mapped to it by the server). */
export type CodeTodo = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string }

/** Claude Code's task-list tools (they replaced TodoWrite): bookkeeping the checklist shows, so they are not transcript rows. `Task` (a subagent) and TaskOutput/TaskStop (background work) are not among them. */
export const CODE_TASK_LIST_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'])

type Call = Extract<CodeEvent, { kind: 'tool_use' }>
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const status = (v: unknown): CodeTodo['status'] | undefined => (v === 'pending' || v === 'in_progress' || v === 'completed' ? v : undefined)

/** The list a TodoWrite call carries. An unknown status is pending: a step is never read as done unless the engine said so. */
export function codeTodosFrom(input: unknown): CodeTodo[] {
  const a = obj(input).todos
  if (!Array.isArray(a)) return []
  return a.slice(0, 50).flatMap((t): CodeTodo[] => {
    const x = obj(t)
    const content = str(x.content)
    return content ? [{ content, status: status(x.status) ?? 'pending', ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}) }] : []
  })
}

/**
 * The calls the session's checklist is built from, oldest first: its latest TodoWrite and the TaskCreate / TaskUpdate calls since. A log that is cut must keep these.
 * A subagent's calls are its own list, and a call that failed changed nothing.
 */
export function codeChecklistCalls(events: readonly CodeEvent[]): Call[] {
  const failed = new Set<string>()
  const out: Call[] = []
  for (let i = events.length - 1; i >= 0; i--) { // from the end, so a result is seen before its call
    const e = events[i]!
    if (e.kind === 'tool_result' && e.isError) failed.add(e.toolUseId)
    if (e.kind !== 'tool_use' || e.agent || failed.has(e.id)) continue
    if (e.name === 'TodoWrite' || e.name === 'TaskCreate' || e.name === 'TaskUpdate') out.push(e)
    if (e.name === 'TodoWrite') break
  }
  return out.reverse()
}

/**
 * The task list. A create's id is in its result ("Task #3 created"); until that arrives it is the next number. An update names its task by `taskId`; status `deleted` removes it.
 * One conversation only counts up, so a create that gets a number no higher than one it was already told of belongs to a new conversation (the session was cleared, or rewound to its start): a new list.
 */
function taskTodos(calls: Call[], events: readonly CodeEvent[]): CodeTodo[] {
  const mine = new Set<CodeEvent>(calls), creates = new Set(calls.flatMap((c) => (c.name === 'TaskCreate' ? [c.id] : [])))
  const ids = new Map<string, string>()
  for (const e of events) {
    if (e.kind !== 'tool_result' || !creates.has(e.toolUseId)) continue
    const m = /Task #(\d+)/.exec(e.tail)
    if (m) ids.set(e.toolUseId, m[1]!)
  }
  const items = new Map<string, CodeTodo>()
  let n = 0 // the highest number on or off the list
  let told = 0 // the highest number a result has given so far
  let batch = new Set<string>() // tasks made since that result: calls side by side get their numbers in any order, so these are the same list
  for (const e of events) {
    if (e.kind === 'tool_result' && ids.has(e.toolUseId)) { told = Math.max(told, Number(ids.get(e.toolUseId))); batch = new Set() }
    if (e.kind !== 'tool_use' || !mine.has(e)) continue
    const x = obj(e.input), activeForm = str(x.activeForm)
    if (e.name === 'TaskCreate') {
      const content = str(x.subject) ?? str(x.description)
      if (!content) continue
      const given = ids.get(e.id)
      if (given && Number(given) <= told) {
        for (const k of [...items.keys()]) if (!batch.has(k)) items.delete(k)
        n = Math.max(0, ...[...batch].map(Number))
        told = 0
      }
      const id = given ?? String(n + 1)
      n = Math.max(n, Number(id))
      batch.add(id)
      items.set(id, { content, status: 'pending', ...(activeForm ? { activeForm } : {}) })
      continue
    }
    const id = String(x.taskId ?? ''), was = items.get(id)
    if (!was) continue
    if (x.status === 'deleted') items.delete(id)
    else items.set(id, { ...was, ...(str(x.subject) ? { content: str(x.subject)! } : {}), ...(status(x.status) ? { status: status(x.status)! } : {}), ...(activeForm ? { activeForm } : {}) })
  }
  return [...items.values()]
}

/** The session's live checklist: its latest TodoWrite, or the task list it has built since. Statuses are only what the engine wrote: a turn ending, a session stopping or another call succeeding completes nothing. */
export function codeChecklist(events: readonly CodeEvent[]): CodeTodo[] {
  const calls = codeChecklistCalls(events)
  const write = calls[0]?.name === 'TodoWrite' ? calls.shift()! : undefined
  return calls.length ? taskTodos(calls, events) : write ? codeTodosFrom(write.input) : []
}

/** "2 of 5" plus the item in progress, for the checklist's collapsed line. */
export function codeTodoSummary(todos: CodeTodo[]): { done: number; total: number; current?: string } {
  const cur = todos.find((t) => t.status === 'in_progress')
  return { done: todos.filter((t) => t.status === 'completed').length, total: todos.length, ...(cur ? { current: cur.activeForm ?? cur.content } : {}) }
}
