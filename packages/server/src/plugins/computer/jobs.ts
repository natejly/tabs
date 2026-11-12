import type { Task } from '@boathouse/protocol'
import { readTail } from '../../jobs.js'
import { cap } from '../../util.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'

const state = (t: Task): string => (t.status !== 'running' ? t.status : t.stalledAt ? 'stalled' : t.idleAt ? 'idle' : 'running')
const line = (t: Task): string =>
  `${t.id} | ${t.kind}${t.worker ? ` (worker ${t.worker})` : ''} | ${t.title} | ${state(t)} | started ${new Date(t.startedAt).toISOString()}${t.status !== 'running' ? ` | exit ${t.exitCode ?? 'n/a'}` : ''}`

const mine = (c: ToolCtx) => c.ctx.tasks.list(c.t.tAgentId)
const find = (c: ToolCtx, id: string): Task => {
  const t = mine(c).find((x) => x.id === id || x.worker === id)
  if (!t) throw new Error(`job_status failed because there is no job "${id}" of yours. Call job_status with no id to list them.`)
  return t
}

/** Last ~60 lines. A job in the box has no host log: use the tail the supervisor last probed (never reach into the box from a read-only tool); a finished job's result already carries its log tail. */
function recent(c: ToolCtx, t: Task): string {
  const text = t.status !== 'running' ? (t.result ?? '') : t.where === 'box' ? c.ctx.tasks.tail(t.id) : readTail(t.logPath, 16_000)
  return cap(text.trim().split('\n').slice(-60).join('\n'), 8_000) || '(no output yet)'
}

export const jobTools: ToolDef[] = [
  {
    name: 'job_status',
    description: "List the background jobs you started (shell commands and workers), or with id show one job's state and its last lines of output. Output a job has not printed is not progress. Do not poll in a loop: a message arrives when the job ends.",
    properties: { id: S('Job id from the list; omit to list jobs') },
    required: [],
    readOnly: true,
    poll: true,
    parentOnly: true,
    summary: (i) => (i.id ? `Check job ${i.id}` : 'List background jobs'),
    async run(i, c) {
      if (typeof i.id === 'string' && i.id) {
        const t = find(c, i.id)
        return `${line(t)}\n${recent(c, t)}`
      }
      const all = mine(c)
      const rows = [...all.filter((t) => t.status === 'running'), ...all.filter((t) => t.status !== 'running').slice(-10)]
      return rows.length ? rows.map(line).join('\n') : 'No background jobs.'
    },
  },
  {
    name: 'job_stop',
    description: 'Stop a background shell job by id (from job_status). For a worker use task with stop; for a coding session or terminal session use its own stop tool.',
    properties: { id: S('Job id from job_status') },
    required: ['id'],
    surface: 'box_shell', // the gate level of starting one
    parentOnly: true,
    summary: (i) => `Stop job ${i.id}`,
    async run(i, c) {
      const t = mine(c).find((x) => x.id === str(i.id, 'id'))
      if (!t) throw new Error(`job_stop failed because there is no job "${i.id}" of yours. Call job_status to list them.`)
      if (t.kind !== 'shell' && t.kind !== 'build') throw new Error(`job_stop failed because ${t.id} is a ${t.kind} job, not a shell job. ${t.kind === 'subagent' ? 'Use task {stop: true, worker}.' : 'Use its own stop tool.'}`)
      if (t.status !== 'running') return `Job ${t.id} already ${t.status}; nothing to stop.`
      return c.ctx.tasks.cancel(t.id) ? `Stopped job ${t.id}.` : `Job ${t.id} could not be stopped.`
    },
  },
]
