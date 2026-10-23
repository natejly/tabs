import type { Task, TaskKind, TaskStatus } from '@boathouse/protocol'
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

  start(agentId: string, kind: TaskKind, title: string, worker?: string, track = true): { task: Task; signal: AbortSignal } {
    const task: Task = { id: uid(), agentId, kind, title, status: 'running', startedAt: Date.now() }
    if (kind === 'subagent') task.worker = worker ?? task.id
    this.coll.put(task)
    const ctrl = new AbortController()
    this.ctrls.set(task.id, ctrl)
    this.ctx.hub.publish('task', task)
    this.event(task, 'started')
    if (track) {
      const sessionId = this.ctx.agents.get(agentId)?.currentSessionId ?? ''
      this.ctx.jobs.open({ agentId, sessionId, kind, title, handle: task.id, wake: false })
    }
    return { task, signal: ctrl.signal }
  }

  /** Latest line while the task is still running. The side panel reads `result`. */
  progress(id: string, line: string): void {
    const task = this.coll.get(id)
    if (!task || task.status !== 'running') return
    task.result = line.slice(0, 4000)
    this.coll.put(task)
    this.ctx.hub.publish('task', task)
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
    this.ctx.jobs.completeByHandle(id, status === 'done' ? 'done' : status === 'failed' ? 'failed' : 'cancelled', { wake: false })
    if (status !== 'cancelled' && notify) {
      // A subagent handoff is hidden: the Bot's reply is what the owner sees, and it ends the turn. A shell task stays a proactive notice.
      const sub = task.kind === 'subagent'
      const verb = status === 'done' ? 'finished' : 'failed'
      const text = sub
        ? `[Background subagent task "${task.title}" ${verb} (worker ${task.worker})]\n${result ?? ''}\n\nReply to the owner with this. Your message ends the turn. To follow up on this work: task {worker: "${task.worker}"}`
        : `[Background ${task.kind} task "${task.title}" ${verb}]\n${result ?? ''}`
      const why = `${sub ? 'Subagent' : 'Background command'} "${task.title}" ${status === 'done' ? 'finished' : 'failed'}`
      void this.ctx.loop.sendPrompt({ agentId: task.agentId, messageId: uid(), text, initiator: 'task', why, ...(sub ? { hidden: true, plain: true } : {}) }).catch(() => {})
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
    this.ctx.tx.add(a.id, a.currentSessionId, {
      kind: 'task_event', taskId: task.id, taskKind: task.kind, title: task.title, event,
      ...(task.result !== undefined && event !== 'started' ? { result: task.result.slice(0, 4000) } : {}),
    })
  }
}
