import { childToolNames, TERMINAL_TOOLS } from '../snapshot.js'
import { errMsg } from '../util.js'
import { S, str, type ToolCtx, type ToolDef } from './types.js'

/** Kept for the legacy tool name and old tests; the limit now comes from Settings.loop.subagentMaxConcurrent. */
export const MAX_RUNNING_SUBAGENTS = 3 // H2

interface TaskInput { agent?: string; description: string; prompt: string; background: boolean; tools?: string[] }

function parseTools(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  return v.filter((x): x is string => typeof x === 'string').map((s) => s.trim()).filter(Boolean)
}

function jobPrompt(description: string, prompt: string, tools: string[]): string {
  const listed = tools.join(', ') || '(none)'
  const noTerm = !tools.some((n) => (TERMINAL_TOOLS as readonly string[]).includes(n))
  return [
    'You are a subagent working for another instance of yourself. Complete the job below on your own, then reply with the final result only (no questions; make reasonable assumptions).',
    `Tools you may use: ${listed}. You have no other tools.${noTerm ? ' You cannot run terminal or shell commands.' : ''}`,
    `Job: ${description}`,
    prompt,
  ].join('\n\n')
}

/** L9: run a job as a child conversation (depth 1: children never get task/spawn_subagent). */
async function startTask(c: ToolCtx, i: TaskInput): Promise<string> {
  const { ctx, t } = c
  if (c.isChild) throw new Error('task failed because subagents cannot start other subagents. Do the work yourself.')
  const max = ctx.settings.get().loop.subagentMaxConcurrent
  if (ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent' && x.status === 'running').length >= max)
    throw new Error(`At most ${max} subagents can run at once; wait for one to finish`)
  let persona = t.agent
  if (i.agent && i.agent !== t.agent.id) {
    const other = ctx.agents.get(i.agent)
    if (!other || other.kind !== 'bot') {
      const bots = ctx.agents.list().filter((a) => a.kind === 'bot').map((a) => `${a.id} (${a.name})`).join(', ')
      throw new Error(`task failed because there is no Bot with id "${i.agent}". Use one of: ${bots}.`)
    }
    persona = other
  }
  const tools = childToolNames(ctx, persona, i.tools)
  const { task, signal } = ctx.tasks.start(t.tAgentId, 'subagent', i.description)
  const mSessionId = `sub:${task.id}`
  const spawned = ctx.tx.toolCall(c.toolUseId)
  if (spawned) ctx.tx.update(spawned.entryId, { taskId: task.id })
  ctx.trace.event({
    type: 'subagent', phase: 'spawn', taskId: task.id, parentAgentId: t.tAgentId,
    parentSessionId: t.tSessionId, toolUseId: c.toolUseId,
  })
  ctx.msgs.append(mSessionId, {
    role: 'user',
    content: jobPrompt(i.description, i.prompt, tools),
  })
  const run = (sig: AbortSignal) =>
    ctx.loop.runConversation({
      t: { ...t, agent: persona, mSessionId, sideSessionId: mSessionId },
      signal: sig, child: true, effort: 'low', quiet: true, source: 'task', tools,
    })
  if (i.background) {
    run(signal)
      .then((text) => ctx.tasks.finish(task.id, 'done', text || '(no output)'))
      .catch((e) => ctx.tasks.finish(task.id, signal.aborted ? 'cancelled' : 'failed', errMsg(e)))
    return `Started subagent task ${task.id} ("${i.description}"). You will receive its result as a new message when it finishes.`
  }
  try {
    const text = await run(AbortSignal.any([c.signal, signal]))
    ctx.tasks.finish(task.id, 'done', text || '(no output)', false)
    return text || '(no output)'
  } catch (e) {
    ctx.tasks.finish(task.id, c.signal.aborted || signal.aborted ? 'cancelled' : 'failed', errMsg(e), false)
    throw new Error(`task failed because ${errMsg(e)}. Do the work yourself or try a smaller job.`)
  }
}

export const taskTools: ToolDef[] = [
  {
    name: 'task',
    description:
      'Hand a self-contained job to a subagent: a copy of you with its own conversation (or, with "agent", another Bot with its own persona and plugins). Pass "tools" as the allowlist it may use; "terminal" grants box_shell / host_shell / host_session_* with the same approval rules as you. Default (tools omitted): your non-shell tools, no terminal. It cannot see this chat, so give complete instructions. By default you wait for the result; with background=true it works while you carry on and you receive the result as a new message.',
    properties: {
      description: S('Short title for the job'),
      prompt: S('Complete, self-contained instructions and the expected result'),
      agent: S('Optional id of another Bot to do the job as (uses that Bot\'s persona and plugins)'),
      background: { type: 'boolean', description: 'true = do not wait; the result arrives later as a message' },
      tools: { type: 'array', items: { type: 'string' }, description: 'Allowlist of tool names the subagent may use. "terminal" grants shell tools (box_shell, host_shell, host_session_*). Omit for the default non-shell set; [] for no tools. task/memory/suggest cannot be granted.' },
    },
    required: ['description', 'prompt'],
    surface: 'subagent',
    parentOnly: true,
    summary: (i) => `Start subagent: ${i.description}`,
    detail: (i) => String(i.prompt),
    run: (i, c) =>
      startTask(c, { description: str(i.description, 'description'), prompt: str(i.prompt, 'prompt'), agent: typeof i.agent === 'string' ? i.agent : undefined, background: i.background === true, tools: parseTools(i.tools) }),
  },
  {
    // Legacy name, kept so existing Bots/prompts keep working: always background.
    name: 'spawn_subagent',
    description: 'Deprecated alias of task with background=true. Start a background subagent to do a self-contained job; you are messaged with its result.',
    properties: {
      title: S('Short title for the job'),
      instructions: S('Complete, self-contained instructions and the expected result'),
      tools: { type: 'array', items: { type: 'string' }, description: 'Allowlist of tool names the subagent may use. "terminal" grants shell tools. Omit for the default non-shell set.' },
    },
    required: ['title', 'instructions'],
    surface: 'subagent',
    parentOnly: true,
    summary: (i) => `Start subagent: ${i.title}`,
    detail: (i) => String(i.instructions),
    run: (i, c) => startTask(c, { description: str(i.title, 'title'), prompt: str(i.instructions, 'instructions'), background: true, tools: parseTools(i.tools) }),
  },
]
