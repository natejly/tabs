import type { Task, TaskKind, TaskStatus } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { uid } from './util.js'

/** Async work (background shell commands, subagents). Results come back as a task_event plus a queued turn. */
export class Tasks {
  private coll: Coll<Task>
  private ctrls = new Map<string, AbortController>()
  constructor(private ctx: Ctx) {
    this.coll = new Coll<Task>(ctx.db, 'tasks')
  }

  list = (agentId?: string): Task[] => this.coll.list(agentId)

  start(agentId: string, kind: TaskKind, title: string): { task: Task; signal: AbortSignal } {
    const task: Task = { id: uid(), agentId, kind, title, status: 'running', startedAt: Date.now() }
    this.coll.put(task)
    const ctrl = new AbortController()
    this.ctrls.set(task.id, ctrl)
    this.ctx.hub.publish('task', task)
    this.event(task, 'started')
    return { task, signal: ctrl.signal }
  }

  /** `notify` false: the caller already has the result (foreground task); no follow-up turn. */
  finish(id: string, status: Exclude<TaskStatus, 'running'>, result?: string, notify = true): void {
    const task = this.coll.get(id)
    if (!task || task.status !== 'running') return
    task.status = status
    task.endedAt = Date.now()
    if (result !== undefined) task.result = result
    this.coll.put(task)
    this.ctrls.delete(id)
    this.ctx.hub.publish('task', task)
    this.event(task, status === 'done' ? 'finished' : status === 'failed' ? 'failed' : 'cancelled')
    if (task.kind === 'subagent') {
      const parent = this.ctx.agents.get(task.agentId)
      this.ctx.trace.event({
        type: 'subagent', phase: 'finish', taskId: task.id, parentAgentId: task.agentId,
        parentSessionId: parent?.currentSessionId, status,
      })
    }
    if (status !== 'cancelled' && notify) {
      // Hand the result back. A subagent wakes the parent to speak; the raw result is not a chat message.
      const done = status === 'done' ? 'finished' : 'failed'
      const sub = task.kind === 'subagent'
      const text = sub
        ? `[Background subagent task "${task.title}" ${done}]\n${result ?? ''}\n\nReply to the owner with this. Your message ends the turn.`
        : `[Background ${task.kind} task "${task.title}" ${done}]\n${result ?? ''}`
      const why = `${sub ? 'Subagent' : 'Background command'} "${task.title}" ${done}`
      void this.ctx.loop.sendPrompt({
        agentId: task.agentId, messageId: uid(), text, initiator: 'task', why, ...(sub ? { silent: true } : {}),
      }).catch(() => {})
    }
  }

  cancel(id: string): boolean {
    const task = this.coll.get(id)
    if (!task || task.status !== 'running') return false
    this.ctrls.get(id)?.abort()
    this.finish(id, 'cancelled', 'Cancelled')
    return true
  }

  /** Tasks cannot outlive the process. */
  recover(): void {
    for (const t of this.coll.list()) if (t.status === 'running') this.finish(t.id, 'cancelled', 'server restarted')
  }

  private event(task: Task, event: 'started' | 'finished' | 'failed' | 'cancelled'): void {
    const a = this.ctx.agents.get(task.agentId)
    if (!a) return
    // Subagent events live on the child session so they don't render as the parent's last message.
    const sessionId = task.kind === 'subagent' ? `sub:${task.id}` : a.currentSessionId
    this.ctx.tx.add(a.id, sessionId, {
      kind: 'task_event', taskId: task.id, taskKind: task.kind, title: task.title, event,
      ...(task.result !== undefined && event !== 'started' ? { result: task.result.slice(0, 4000) } : {}),
    })
  }
}
