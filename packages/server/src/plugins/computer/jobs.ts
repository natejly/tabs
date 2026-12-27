import type { Task } from '@boathouse/protocol'
import { cap } from '../../util.js'
import { taint } from '../files/tools.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'

const state = (t: Task): string => (t.status !== 'running' ? t.status : t.stopFailedAt ? 'stop not confirmed, may still be running' : t.stoppingAt ? 'stopping' : t.stalledAt ? 'stalled' : t.idleAt ? 'idle' : 'running')
const line = (t: Task): string =>
  `${t.id} | ${t.kind}${t.worker ? ` (worker ${t.worker})` : ''} | ${t.title} | ${state(t)} | started ${new Date(t.startedAt).toISOString()}${t.status !== 'running' ? ` | exit ${t.exitCode ?? 'n/a'}` : ''}`

/** The Bot a job belongs to: the one that started it (`tAgentId` is the thread's owner, which a crew or a host's guest shares with other Bots). */
const owner = (t: Task) => t.homeAgentId ?? t.boxAgentId
const mine = (c: ToolCtx) => c.ctx.tasks.list().filter((t) => owner(t) === c.t.agent.id)
/** Newest first match: a worker id covers every run of that worker. */
const find = (c: ToolCtx, id: string): Task => {
  const t = mine(c).filter((x) => x.id === id || x.worker === id).sort((a, b) => a.startedAt - b.startedAt).at(-1)
  if (!t) throw new Error(`job_status failed because there is no job "${id}" of yours. Call job_status with no id to list them.`)
  return t
}
/** Only a shell job in the box has output this tool may show; every other kind has its own reader behind its own gate. */
const readerFor = (t: Task): string =>
  t.kind === 'subagent' ? `Its result arrives as a message; follow up with task {worker: "${t.worker ?? t.id}"}.`
    : t.handle?.startsWith('claude-code:') ? 'Read it with code_status.'
    : t.kind === 'cli' ? 'Read it with host_session_read.'
    : 'Its output is not shown here.'

/** Last ~60 lines of a box job. Uses the tail the supervisor last probed (never reach into the box from a read-only tool); a finished job's result already carries its log tail. */
function recent(c: ToolCtx, t: Task): string {
  const text = t.status !== 'running' ? (t.result ?? '') : c.ctx.tasks.tail(t.id)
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
        if (t.where !== 'box' || (t.kind !== 'shell' && t.kind !== 'build')) return `${line(t)}\n${readerFor(t)}`
        for (const s of c.ctx.tasks.sourcesOf(t.id)) taint(c, s) // a box command can print a tagged file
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
      if (!c.ctx.tasks.cancel(t.id)) return `Job ${t.id} could not be stopped.`
      return (await c.ctx.tasks.stopped(t.id)) ? `Stopped job ${t.id}.` : `Asked job ${t.id} to stop, but that is not confirmed yet: it may still be running. Check it with job_status.`
    },
  },
]
