import { wakeFailed } from '../../errors.js'
import { eventLine, quoted } from '../../eventline.js'
import fs from 'node:fs'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { mem } from '../claude-code/memory.js'
import { isRepo } from '../claude-code/repos.js'
import { CODING_FREE_PCT, CODING_PAUSE_PCT, guardQuickFile, hasCodingSkill } from '../coding/gate.js'
import { termRead, termReady, termSeed } from '../claude-code/term.js'
import { config as codeConfig } from '../claude-code/store.js'
import { beginRun, cursorModel, forceFor, ownerInput, pauseLive, runView, type Job, type Sink } from './run.js'

const Input = z.object({
  text: z.string().max(4000).optional(),
  cols: z.number().int().min(2).max(500).optional(), rows: z.number().int().min(2).max(200).optional(),
}).refine((b) => !!b.text?.trim() || (b.cols !== undefined && b.rows !== undefined), { message: 'Nothing to send' })

const GUIDE = 'cursor_run codes in a git repo (headless, new worktree). Follow the cursor_run rules in your instructions. A follow-up passes resume and is queued; do not paste into a terminal.'

function sinkFor(ctx: Ctx, agentId: string, taskId: string, handle: string, title: string, signal: AbortSignal): Sink {
  return {
    signal,
    progress: (line) => ctx.tasks.touchHandle(handle, line),
    finish: (ok, summary) => {
      ctx.tasks.finish(taskId, ok ? 'done' : 'failed', summary, false)
      const verb = ok ? 'finished' : 'failed'
      const text = `[Cursor run "${title}" ${verb}]\n${summary}\n\nReply to the owner with the files and the run output above. Your message ends the turn. A follow-up is another cursor_run with resume set to the session id above. Do not paste into a terminal, and do not claim a check the output does not show.`
      void ctx.loop.sendPrompt({ agentId, messageId: uid(), text, initiator: 'task', why: `Cursor run "${title}" ${verb}`, inheritSources: ['cursor'], hidden: true, plain: true }).catch((e) => wakeFailed(ctx, agentId, `Cursor run "${title}"`, e))
    },
  }
}

const FINISH = 'Finish protocol: commit, merge the latest integration branch, push (re-merge if rejected, never force), and report what git shows.'

async function go(ctx: Ctx, job: Omit<Job, 'taskId' | 'onSpawn' | 'force'>, run: { source?: string; tainted?: boolean }): Promise<string> {
  const force = forceFor(ctx.agents.get(job.agentId), run)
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
  try { how = await beginRun(ctx, { ...job, force, interactive: codeConfig(ctx).interactive !== false, taskId: task.id, onSpawn: (proc, cwd) => ctx.tasks.attach(task.id, { pid: proc.pid, cwd, where: 'host', watchPid: !!proc.pid }) }, sink) }
  catch (e) { ctx.tasks.finish(task.id, 'failed', errMsg(e), false); throw e }
  return how === 'queued'
    ? `Queued a resumed cursor run (${task.id}). It starts with --resume when the current run exits. Do not type into a terminal, and do not claim it has started.`
    : `Started cursor-agent (${task.id}) in a git worktree, model ${job.model}${force ? ', --force ON (commands run unsandboxed without asking)' : ', no --force (prompts appear in the terminal)'}. The result will list files from git status and the run output. Do not describe progress this result has not confirmed.`
}

const realRepo = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }

const tools: ToolDef[] = [{
  name: 'cursor_run',
  description: 'Start cursor-agent headless in a new git worktree. Only for real coding work in a repo; never for quick file or shell tasks. Follow the cursor_run rules. resume continues a session. Report only what this call returns.',
  parentOnly: true,
  outboundWhenTainted: true, // same shape as claude_code_start's GATED: injected content must not start an unsandboxed agent unasked
  surface: 'host_shell',
  properties: {
    repo: S('Absolute path of the git repo'),
    prompt: S('Self-contained instructions for this run'),
    title: S('Short title for the task list'),
    resume: S('Session id from an earlier cursor_run'),
    model: S('cursor-agent model id (e.g. auto), only if the owner names one or the default is rejected'),
  },
  required: ['repo', 'prompt'],
  async prepare(i) { return guardQuickFile(i) },
  summary: (i) => `Cursor (runs commands on the host with no sandbox): ${String(i.title || i.prompt || '').slice(0, 80)}`,
  async run(i, c) {
    const repo = realRepo(str(i.repo, 'repo').trim()) // symlinks resolved so the checked path is the one git runs in
    const prompt = str(i.prompt, 'prompt').trim()
    if (!repo.startsWith('/') || prompt.length === 0) throw new Error('repo must be an absolute path and prompt must not be empty')
    if (!repo.startsWith('/') || !isRepo(repo)) throw new Error('repo must be an absolute path to a git work tree')
    const asked = typeof i.model === 'string' ? i.model.trim() : ''
    if (asked && !/^[\w.:-]{1,80}$/.test(asked)) throw new Error('model must be a plain model id such as grok-4.7-high or auto')
    const model = asked || cursorModel(c.t.agent.model, c.ctx.settings.get().model)
    const resume = typeof i.resume === 'string' && i.resume.trim() ? i.resume.trim() : undefined
    const title = (typeof i.title === 'string' && i.title.trim() ? i.title.trim() : prompt).slice(0, 80)
    const out = await go(c.ctx, { agentId: c.t.agent.id, repo, prompt, model, title, resume }, { source: c.source, tainted: c.turn.tainted })
    if (out.startsWith('Started cursor-agent (')) {
      const id = out.slice(out.indexOf('(') + 1, out.indexOf(')'))
      eventLine(c.ctx, c.t.tAgentId || c.t.agent.id, c.t.tSessionId || c.t.agent.currentSessionId, `Started coding ${quoted(title)}`, { kind: 'code', id })
    }
    return out
  },
}]

/** Stop a Bot: cancel its running cursor runs (the task signal ends the process). Replaces the kernel's handle regex. */
const stopRuns = (ctx: Ctx, agentId: string): number => {
  let n = 0
  for (const t of ctx.tasks.list(agentId)) if (t.status === 'running' && (t.handle ?? '').startsWith('cursor:') && ctx.tasks.cancel(t.id)) n++
  return n
}

const plugin: PluginManifest = {
  id: 'cursor',
  capabilities: ['host_shell'],
  name: 'Cursor',
  icon: 'code',
  version: '1.0.0',
  app: true,
  haltAgent: stopRuns,
  halt: (ctx) => ctx.agents.list().reduce((n, a) => n + stopRuns(ctx, a.id), 0),
  description: 'cursor-agent runs in a git worktree, non-interactively',
  tools,
  hot: [],
  outbound: [],
  defaultEnabled: false,
  guide: GUIDE,
  routes(app, ctx) {
    app.get('/api/cursor/runs/:taskId', (c) => c.json(runView(ctx, c.req.param('taskId'))))
    app.get('/api/cursor/runs/:taskId/term', (c) => {
      const id = c.req.param('taskId')
      if (!termReady(ctx, id)) {
        const lines = runView(ctx, id).lines
        termSeed(ctx, id, lines.length ? `${lines.join('\n')}\n` : '')
      }
      const q = Number(c.req.query('after'))
      return c.json(termRead(ctx, id, Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
    })
    app.post('/api/cursor/runs/:taskId/input', async (c) => {
      if ((c as unknown as { get(k: string): { kind?: string } | undefined }).get('principal')?.kind !== 'owner') return c.json({ error: 'Only the home device can do that' }, 403)
      const p = Input.safeParse(await c.req.json().catch(() => null))
      if (!p.success) throw new HttpError(400, 'Nothing to send')
      const b = p.data
      ownerInput(ctx, c.req.param('taskId'), b.text, b.cols !== undefined && b.rows !== undefined ? { cols: b.cols, rows: b.rows } : undefined)
      return c.json({ ok: true })
    })
  },
}
export default plugin
