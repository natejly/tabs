import type { Ctx } from '../../ctx.js'
import { errMsg, uid } from '../../util.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { mem } from '../claude-code/memory.js'
import { CODING_FREE_PCT, CODING_PAUSE_PCT, hasCodingSkill } from '../coding/gate.js'
import { beginRun, cursorModel, pauseLive, type Job, type Sink } from './run.js'

const GUIDE = 'Coding in a git repo uses cursor_run: non-interactive, new worktree, no tmux and no pasted prompts. A follow-up while a run is going is queued and starts with --resume. Report only git status and the run output. Never say it is loading or finished before that result.'

function sinkFor(ctx: Ctx, agentId: string, taskId: string, handle: string, title: string, signal: AbortSignal): Sink {
  return {
    signal,
    progress: (line) => ctx.tasks.touchHandle(handle, line),
    finish: (ok, summary) => {
      ctx.tasks.finish(taskId, ok ? 'done' : 'failed', summary, false)
      const verb = ok ? 'finished' : 'failed'
      const text = `[Cursor run "${title}" ${verb}]\n${summary}\n\nReply to the owner with the files and the run output above. Your message ends the turn. A follow-up is another cursor_run with resume set to the session id above. Do not paste into a terminal, and do not claim a check the output does not show.`
      void ctx.loop.sendPrompt({ agentId, messageId: uid(), text, initiator: 'task', why: `Cursor run "${title}" ${verb}`, hidden: true, plain: true }).catch(() => {})
    },
  }
}

const FINISH = 'Finish protocol: commit, merge the latest integration branch, push (re-merge if rejected, never force), and report what git shows.'

async function go(ctx: Ctx, job: Omit<Job, 'taskId' | 'onSpawn'>): Promise<string> {
  if (hasCodingSkill(ctx.agents.get(job.agentId))) {
    const free = mem.level()
    if (free < CODING_PAUSE_PCT && pauseLive(ctx, job.agentId)) throw new Error(`Paused the newest coding job; only ${Math.round(free)}% memory is free.`)
    if (free < CODING_FREE_PCT) throw new Error(`Only ${Math.round(free)}% memory is free. Coding runs start at ${CODING_FREE_PCT}% or more.`)
    job = { ...job, prompt: `${job.prompt}\n\n${FINISH}` }
  }
  const { task, signal } = ctx.tasks.start(job.agentId, 'cli', job.title, undefined, {
    sessionId: ctx.agents.get(job.agentId)?.currentSessionId, where: 'host', watchPid: false, cwd: job.repo,
  })
  const handle = `cursor:${task.id}`
  ctx.tasks.attach(task.id, { handle })
  const sink = sinkFor(ctx, job.agentId, task.id, handle, job.title, signal)
  let how: 'started' | 'queued'
  try { how = await beginRun(ctx, { ...job, taskId: task.id, onSpawn: (proc, cwd) => ctx.tasks.attach(task.id, { pid: proc.pid, cwd, where: 'host', watchPid: !!proc.pid }) }, sink) }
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
