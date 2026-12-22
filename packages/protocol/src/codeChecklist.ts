import type { CodeEvent } from './index.js'

/** One checklist item of a coding session, in Claude's TodoWrite shape (Codex and ACP plans are mapped to it by the server). `id` is a task-list id (TaskCreate), absent on a plain TodoWrite. */
export type CodeTodo = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string; id?: string }

/** Claude Code's task-list tools (they replaced TodoWrite): bookkeeping the checklist shows, so they are not transcript rows. `Task` (a subagent) and TaskOutput/TaskStop (background work) are not among them. */
export const CODE_TASK_LIST_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'])

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const status = (v: unknown): CodeTodo['status'] | undefined => (v === 'pending' || v === 'in_progress' || v === 'completed' ? v : undefined)

/** The list a TodoWrite call carries. An unknown status is pending: a step is never read as done unless the engine said so. */
export function codeTodosFrom(input: unknown): CodeTodo[] {
  const a = obj(input).todos
  if (!Array.isArray(a)) return []
  return a.slice(0, 50).flatMap((t): CodeTodo[] => {
    const x = obj(t)
    const content = str(x.content)
    return content ? [{ content, status: status(x.status) ?? 'pending', ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}), ...(str(x.id) ? { id: str(x.id)! } : {}) }] : []
  })
}

/** True for the list the server writes when the events a task list was built from are about to be trimmed (`input.snapshot`): it carries the task ids, so later TaskUpdate calls still find their task. */
export const isChecklistSnapshot = (e: CodeEvent): boolean => e.kind === 'tool_use' && e.name === 'TodoWrite' && obj(e.input).snapshot === true

type Item = { id: string; todo: CodeTodo }
/**
 * The task list built from TaskCreate and TaskUpdate calls in order, on top of `seed` (a snapshot's items). A create's id is in its result ("Task #3 created");
 * until that arrives it is the next number. An update names its task by `taskId`; status `deleted` removes it. A call whose result is an error changed nothing.
 */
function taskTodos(events: CodeEvent[], from: number, seed: CodeTodo[]): CodeTodo[] {
  const items: Item[] = seed.flatMap((t) => (t.id ? [{ id: t.id, todo: t }] : []))
  const created = new Map<string, Item>()
  const undo = new Map<string, () => void>() // TaskUpdate call id -> put back what it changed
  let n = items.reduce((m, it) => Math.max(m, Number(it.id) || 0), 0)
  for (let i = from; i < events.length; i++) {
    const e = events[i]!
    if (e.kind === 'tool_result') {
      const it = created.get(e.toolUseId)
      const m = /Task #(\d+)/.exec(e.tail)
      if (it && m && !e.isError) { it.id = m[1]!; n = Math.max(n, Number(m[1])) }
      else if (it && e.isError) { const at = items.indexOf(it); if (at >= 0) items.splice(at, 1) }
      if (e.isError) undo.get(e.toolUseId)?.()
      undo.delete(e.toolUseId)
      continue
    }
    if (e.kind !== 'tool_use' || e.agent) continue
    const x = obj(e.input)
    if (e.name === 'TaskCreate') {
      const content = str(x.subject) ?? str(x.description)
      if (!content) continue
      const it: Item = { id: String(++n), todo: { content, status: 'pending', ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}) } }
      items.push(it); created.set(e.id, it)
    } else if (e.name === 'TaskUpdate') {
      const at = items.findIndex((it) => it.id === String(x.taskId ?? ''))
      if (at < 0) continue
      const it = items[at]!
      const was = it.todo
      if (x.status === 'deleted') { items.splice(at, 1); undo.set(e.id, () => { if (!items.includes(it)) items.splice(Math.min(at, items.length), 0, it) }); continue }
      it.todo = { ...was, ...(status(x.status) ? { status: status(x.status)! } : {}), ...(str(x.subject) ? { content: str(x.subject)! } : {}), ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}) }
      undo.set(e.id, () => { it.todo = was })
    }
  }
  return items.slice(0, 50).map((it) => ({ ...it.todo, id: it.id }))
}

/**
 * The session's live checklist: its own latest TodoWrite, or the task list it has built since with TaskCreate / TaskUpdate (a subagent's list is its own).
 * Statuses are only what the engine wrote: nothing is completed by a turn ending, a session stopping or any other call succeeding.
 */
export function codeChecklist(events: CodeEvent[]): CodeTodo[] {
  let write = -1, task = -1
  for (let i = events.length - 1; i >= 0 && (write < 0 || task < 0); i--) {
    const e = events[i]!
    if (e.kind !== 'tool_use' || e.agent) continue
    if (write < 0 && e.name === 'TodoWrite') write = i
    if (task < 0 && (e.name === 'TaskCreate' || e.name === 'TaskUpdate')) task = i
  }
  const w = write >= 0 ? (events[write] as Extract<CodeEvent, { kind: 'tool_use' }>) : undefined
  const base = w ? codeTodosFrom(w.input) : []
  if (task > write) return taskTodos(events, write + 1, w && isChecklistSnapshot(w) ? base : [])
  return base
}

/** "2 of 5" plus the item in progress, for the checklist's collapsed line. */
export function codeTodoSummary(todos: CodeTodo[]): { done: number; total: number; current?: string } {
  const cur = todos.find((t) => t.status === 'in_progress')
  return { done: todos.filter((t) => t.status === 'completed').length, total: todos.length, ...(cur ? { current: cur.activeForm ?? cur.content } : {}) }
}
