import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { beginRun, cursorModel, type Job, type Sink } from './run.js'

const GUIDE = 'Coding in a git repo uses cursor_run: non-interactive, new worktree, no tmux and no pasted prompts. A follow-up while a run is going is queued and starts with --resume. Report only git status and the run output. Never say it is loading or finished before that result.'

function sinkFor(ctx: Ctx, taskId: string, open: () => string, signal: AbortSignal): Sink & { bind(proc: { pid?: number }): void } {
  return {
    signal,
    bind: (proc) => ctx.jobs.attach(open(), proc),
    progress: (line) => { ctx.jobs.append(open(), line); ctx.tasks.progress(taskId, line) },
    finish: (ok, summary) => {
      const id = open()
      ctx.jobs.append(id, summary)
      ctx.jobs.complete(id, ok ? 'done' : 'failed', { exitCode: ok ? 0 : 1 })
      ctx.tasks.finish(taskId, ok ? 'done' : 'failed', summary, false)
    },
  }
}

async function go(ctx: Ctx, job: Omit<Job, 'taskId' | 'onSpawn'>): Promise<string> {
  const { task, signal } = ctx.tasks.start(job.agentId, 'subagent', job.title, undefined, false)
  let jobId = ''
  const open = () => jobId || (jobId = ctx.jobs.open({
    agentId: job.agentId, sessionId: ctx.agents.get(job.agentId)?.currentSessionId ?? '',
    kind: 'cursor', title: job.title, handle: task.id, cwd: job.repo, wake: true,
  }).id)
  const sink = sinkFor(ctx, task.id, open, signal)
  let how: 'started' | 'queued'
  try { how = await beginRun(ctx, { ...job, taskId: task.id, onSpawn: (proc) => sink.bind(proc) }, sink) }
  catch (e) { ctx.tasks.finish(task.id, 'failed', errMsg(e), false); throw e }
  return how === 'queued'
    ? `Queued a resumed cursor run (${task.id}). It starts with --resume when the current run exits. Do not type into a terminal, and do not claim it has started.`
    : `Started cursor-agent (${task.id}) in a git worktree, model ${job.model}. The result will list files from git status and the run output. Do not describe progress this result has not confirmed.`
}

const tools: ToolDef[] = [{
  name: 'cursor_run',
  description: 'Run cursor-agent non-interactively (-p --force --output-format stream-json) in a new git worktree. Default model grok-4.7-high. You are told when it finishes, with git status files and the run output. Report only that. A follow-up passes resume (the session id) and starts a new --resume process. Do not use host_session or paste into a terminal.',
  parentOnly: true,
  surface: 'host_shell',
  properties: {
    repo: S('Absolute path of the git repo'),
    prompt: S('Self-contained instructions for this run'),
    title: S('Short title for the task list'),
    resume: S('Session id from an earlier cursor_run result. Starts a new process with --resume in the same worktree.'),
  },
  required: ['repo', 'prompt'],
  summary: (i) => `Cursor: ${String(i.title || i.prompt || '').slice(0, 80)}`,
  async run(i, c) {
    const repo = str(i.repo, 'repo').trim()
    const prompt = str(i.prompt, 'prompt').trim()
    if (!repo.startsWith('/') || prompt.length === 0) throw new Error('repo must be an absolute path and prompt must not be empty')
    const model = cursorModel(c.t.agent.model, c.ctx.settings.get().model)
    const resume = typeof i.resume === 'string' && i.resume.trim() ? i.resume.trim() : undefined
    const title = (typeof i.title === 'string' && i.title.trim() ? i.title.trim() : prompt).slice(0, 80)
    return go(c.ctx, { agentId: c.t.agent.id, repo, prompt, model, title, resume })
  },
}]

const plugin: PluginManifest = {
  id: 'cursor',
  name: 'Cursor',
  icon: 'code',
  version: '1.0.0',
  description: 'cursor-agent runs in a git worktree, non-interactively',
  tools,
  hot: ['cursor_run'],
  outbound: [],
  defaultEnabled: true,
  guide: GUIDE,
}
export default plugin
