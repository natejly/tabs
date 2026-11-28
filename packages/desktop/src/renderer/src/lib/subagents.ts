import type { Entry, EntryBody, Task } from '@boathouse/protocol'
import { toolLabel } from './groupEntries'
import { visibleTasks } from './tasks'

const RECENT = 5

/** Running subagents, then the newest finished ones. */
export function subagentRows<T extends Pick<Task, 'id' | 'kind' | 'status' | 'startedAt'>>(tasks: T[], recent = RECENT): T[] {
  const mine = visibleTasks(tasks).filter((t) => t.kind === 'subagent')
  const byNew = (a: T, b: T) => b.startedAt - a.startedAt || (a.id < b.id ? -1 : 1)
  const running = mine.filter((t) => t.status === 'running').sort(byNew)
  const done = mine.filter((t) => t.status !== 'running').sort(byNew).slice(0, recent)
  return [...running, ...done]
}

/** Running subagents first, then the newest finished; the finished tail is capped unless `all`. `hidden` is how many the cap left out. */
export function subagentCards<T extends Pick<Task, 'id' | 'kind' | 'status' | 'startedAt' | 'sessionId'>>(tasks: T[], sessionId?: string, all = false): { rows: T[]; hidden: number } {
  const mine = tasks.filter((t) => !(sessionId && t.sessionId && t.sessionId !== sessionId)) // another chat of the same Bot keeps its own
  const full = subagentRows(mine, Infinity)
  const rows = all ? full : subagentRows(mine)
  return { rows, hidden: full.length - rows.length }
}

/** The card's status word and the one-line step: the last line the subagent reported while it runs. */
export const subagentState = (t: Pick<Task, 'status'>): 'running' | 'done' | 'failed' => t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'done'
export const subagentStep = (t: Pick<Task, 'status' | 'result'>): string => t.status === 'running' ? (t.result?.split('\n').filter((l) => l.trim()).at(-1)?.trim() ?? '') : ''

const BRIEF_TOOLS = new Set(['task', 'spawn_subagent', 'run_in_background', 'ask_bot'])

export type ThreadLine =
  | { kind: 'brief'; id: string; at: number; text: string }
  | { kind: 'reply'; id: string; at: number; text: string }
  | { kind: 'tool'; id: string; at: number; text: string; muted: boolean; running: boolean }

/** The orchestrator's prompt, not the wrapper the runtime adds around it. */
export function briefText(input: unknown): string {
  const o = (input ?? {}) as Record<string, unknown>
  for (const k of ['prompt', 'instructions', 'question']) {
    if (typeof o[k] === 'string' && o[k].trim()) return o[k].trim()
  }
  return ''
}

type ToolBody = Extract<EntryBody, { kind: 'tool_call' }>

/** Orchestrator briefs (parent tool calls) plus the subagent's replies and tools, oldest first. */
export function subagentThread(taskId: string, parent: Entry[], child: Entry[]): ThreadLine[] {
  const lines: ThreadLine[] = []
  for (const e of parent) {
    if (e.body.kind !== 'tool_call') continue
    const b = e.body
    if (b.taskId !== taskId || !BRIEF_TOOLS.has(b.name)) continue
    const text = briefText(b.input)
    if (text) lines.push({ kind: 'brief', id: e.entryId, at: e.createdAt, text })
  }
  for (const e of child) {
    const b = e.body
    if (b.kind === 'assistant_text' && b.text.trim()) lines.push({ kind: 'reply', id: e.entryId, at: e.createdAt, text: b.text })
    else if (b.kind === 'tool_call' && b.name !== 'todo_write' && b.name !== 'pass') lines.push(toolLine(e.entryId, e.createdAt, b))
  }
  lines.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  return lines
}

function toolLine(id: string, at: number, b: ToolBody): ThreadLine {
  return {
    kind: 'tool', id, at, text: toolLabel(b.name, b.input),
    muted: b.status === 'done' || b.status === 'cancelled' || b.status === 'denied',
    running: b.status === 'running',
  }
}

/** A finished task with no transcript yet still shows its result as the subagent's reply. */
export function withResult(lines: ThreadLine[], task: Pick<Task, 'id' | 'result' | 'startedAt' | 'endedAt'>): ThreadLine[] {
  if (lines.some((l) => l.kind === 'reply') || !task.result?.trim()) return lines
  return [...lines, { kind: 'reply', id: `result:${task.id}`, at: task.endedAt ?? task.startedAt, text: task.result }]
}
