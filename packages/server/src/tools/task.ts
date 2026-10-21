import { presentAsk, presentTask } from '../plugins/agents/present.js'
import { conciergeRefusal, confirmRoute, patchExchange, refusal, saveExchange } from '../plugins/agents/exchange.js'
import { errMsg } from '../util.js'
import { S, str, type ToolCtx, type ToolDef } from './types.js'

/** Kept for the legacy tool name and old tests; the limit now comes from Settings.loop.subagentMaxConcurrent. */
export const MAX_RUNNING_SUBAGENTS = 3 // H2

interface TaskInput { agent?: string; description: string; prompt: string; background: boolean; /** Asked through ask_bot: the card says "Asked X". */ ask?: boolean }

/** L9: run a job as a child conversation (depth 1: children never get task/spawn_subagent). */
async function startTask(c: ToolCtx, i: TaskInput): Promise<string> {
  const { ctx, t } = c
  if (c.isChild) throw new Error('task failed because subagents cannot start other subagents. Do the work yourself.')
  const max = ctx.settings.get().loop.subagentMaxConcurrent
  if (ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent' && x.status === 'running').length >= max)
    throw new Error(`At most ${max} subagents can run at once; wait for one to finish`)
  let persona = t.agent
  if (i.agent && i.agent !== t.agent.id && i.agent.toLowerCase() !== t.agent.name.toLowerCase()) {
    const bots = ctx.agents.list().filter((a) => a.kind === 'bot' && !a.archived)
    const byId = bots.filter((a) => a.id === i.agent)
    const hits = byId.length ? byId : bots.filter((a) => a.name.toLowerCase() === i.agent!.toLowerCase())
    if (hits.length !== 1) {
      const valid = bots.filter((a) => a.id !== t.agent.id).map((a) => `${a.name} (${a.id})`).join(', ')
      throw new Error(`task failed because ${hits.length ? `the name "${i.agent}" is ambiguous; pass the id` : `there is no Bot with id or name "${i.agent}"`}. Use one of: ${valid}.`)
    }
    persona = hits[0]
  }
  const asked = persona.id !== t.agent.id
  if (asked) {
    // The owner's pause and mute controls, the kill switch and the front-door rule cover a private ask as well as a posted message.
    const no = refusal(ctx, t.agent.id, persona.id, 1) ?? conciergeRefusal(c, persona.name)
    if (no) throw new Error(`ask_bot failed because ${no}`)
  }
  if (asked) {
    await confirmRoute(c, 'ask_bot', persona.name, i.prompt)
    // Parallel asks in one round all passed the check above before any was saved, and the Suggest card waited: look again.
    const late = refusal(ctx, t.agent.id, persona.id, 1)
    if (late) throw new Error(`ask_bot failed because ${late}`)
  }
  if (asked) ctx.agents.touch(persona.id)
  const { task, signal } = ctx.tasks.start(t.tAgentId, 'subagent', asked ? `Asked ${persona.name}` : i.description)
  const mSessionId = `sub:${task.id}`
  // Asking another Bot is a Bot-to-Bot exchange: the card, the Activity tab and the audit trail all read this record. Its id is the task id (the side session is `sub:<id>`).
  if (asked) {
    saveExchange(ctx, { id: task.id, kind: 'ask', from: t.agent.id, to: persona.id, text: i.prompt.slice(0, 4000), replyTo: false, hop: 1, status: 'thinking', at: Date.now(), fromChat: t.tAgentId, fromEntryId: c.toolEntryId, taint: c.turn.tainted })
    ctx.audit.log('bot_ask', t.agent.id, { to: persona.id, exchangeId: task.id })
  }
  const done = (status: 'replied' | 'failed', text: string) => { if (asked) patchExchange(ctx, task.id, { status, repliedAt: Date.now(), replyText: text.slice(0, 4000) }) }
  ctx.msgs.append(mSessionId, {
    role: 'user',
    content: `You are a subagent working for another instance of yourself. Complete the job below on your own, then reply with the final result only (no questions; make reasonable assumptions).\n\nJob: ${i.description}\n\n${i.prompt}`,
  })
  // P5: a child of a tainted turn starts tainted (it may be handed private data); snapshot now, since a background parent keeps running.
  const inheritSources = c.turn.tainted ? [...c.turn.sources] : undefined
  const run = (sig: AbortSignal) =>
    ctx.loop.runConversation({ t: { ...t, agent: persona, mSessionId, ...(asked ? { via: c.toolUseId } : {}) }, signal: sig, child: true, effort: 'low', quiet: true, source: 'task', inheritSources })
  if (i.background) {
    run(signal)
      .then((text) => (done('replied', text), ctx.tasks.finish(task.id, 'done', text || '(no output)')))
      .catch((e) => (done('failed', errMsg(e)), ctx.tasks.finish(task.id, signal.aborted ? 'cancelled' : 'failed', errMsg(e))))
    return `Started subagent task ${task.id} ("${i.description}"). You will receive its result as a new message when it finishes.`
  }
  try {
    const text = await run(AbortSignal.any([c.signal, signal]))
    done('replied', text)
    ctx.tasks.finish(task.id, 'done', text || '(no output)', false)
    return text || '(no output)'
  } catch (e) {
    done('failed', errMsg(e))
    ctx.tasks.finish(task.id, c.signal.aborted || signal.aborted ? 'cancelled' : 'failed', errMsg(e), false)
    throw new Error(`task failed because ${errMsg(e)}. Do the work yourself or try a smaller job.`)
  }
}

export const taskTools: ToolDef[] = [
  {
    name: 'ask_bot',
    description:
      'Ask another Bot a question and wait for its answer. It runs privately with its own persona, memory and tools (it cannot see this chat, so include what it needs) and its answer comes back as this result. It cannot ask further Bots. Use message_bot instead to hand something off without waiting.',
    properties: {
      bot: S('Id or exact name of the Bot to ask'),
      question: S('The complete question or small job, with any context it needs'),
    },
    required: ['bot', 'question'],
    surface: 'subagent',
    parentOnly: true,
    present: presentAsk,
    summary: (i) => `Ask ${i.bot}: ${String(i.question).slice(0, 80)}`,
    detail: (i) => String(i.question),
    run: (i, c) => startTask(c, { agent: str(i.bot, 'bot'), description: `Ask ${str(i.bot, 'bot')}`, prompt: str(i.question, 'question'), background: false, ask: true }),
  },
  {
    // Older name of ask_bot (and of background copies of yourself); still works.
    name: 'task',
    description:
      'Hand a self-contained job to a subagent: a copy of you with its own conversation, your computer, web and memory tools (or, with "agent", another Bot with its own persona and plugins). It cannot see this chat, so give complete instructions. By default you wait for the result; with background=true it works while you carry on and you receive the result as a new message.',
    properties: {
      description: S('Short title for the job'),
      prompt: S('Complete, self-contained instructions and the expected result'),
      agent: S('Optional id or exact name of another Bot to do the job as (uses that Bot\'s persona and plugins)'),
      background: { type: 'boolean', description: 'true = do not wait; the result arrives later as a message' },
    },
    required: ['description', 'prompt'],
    surface: 'subagent',
    parentOnly: true,
    present: presentTask,
    summary: (i) => `Start subagent: ${i.description}`,
    detail: (i) => String(i.prompt),
    run: (i, c) =>
      startTask(c, { description: str(i.description, 'description'), prompt: str(i.prompt, 'prompt'), agent: typeof i.agent === 'string' ? i.agent : undefined, background: i.background === true }),
  },
  {
    // Legacy name, kept so existing Bots/prompts keep working: always background.
    name: 'spawn_subagent',
    description: 'Deprecated alias of task with background=true. Start a background subagent to do a self-contained job; you are messaged with its result.',
    properties: { title: S('Short title for the job'), instructions: S('Complete, self-contained instructions and the expected result') },
    required: ['title', 'instructions'],
    surface: 'subagent',
    parentOnly: true,
    present: presentTask,
    summary: (i) => `Start subagent: ${i.title}`,
    detail: (i) => String(i.instructions),
    run: (i, c) => startTask(c, { description: str(i.title, 'title'), prompt: str(i.instructions, 'instructions'), background: true }),
  },
]
