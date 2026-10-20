import { errMsg } from '../util.js'
import { S, str, type ToolDef } from './types.js'

export const MAX_RUNNING_SUBAGENTS = 3 // H2

export const subagentTools: ToolDef[] = [
  {
    name: 'spawn_subagent',
    description:
      'Start a background subagent (a copy of you with its own conversation, your computer, web and memory tools) to do a self-contained job while you carry on. Give it complete instructions: it cannot see this chat. When it finishes you receive its result as a new message.',
    properties: { title: S('Short title for the job'), instructions: S('Complete, self-contained instructions and the expected result') },
    required: ['title', 'instructions'],
    surface: 'subagent',
    summary: (i) => `Start subagent: ${i.title}`,
    detail: (i) => String(i.instructions),
    async run(i, c) {
      const { ctx, t } = c
      const title = str(i.title, 'title')
      if (ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent' && x.status === 'running').length >= MAX_RUNNING_SUBAGENTS)
        throw new Error(`At most ${MAX_RUNNING_SUBAGENTS} subagents can run at once; wait for one to finish`)
      const { task, signal } = ctx.tasks.start(t.tAgentId, 'subagent', title)
      const mSessionId = `sub:${task.id}`
      ctx.msgs.append(mSessionId, {
        role: 'user',
        content: `You are a subagent working for another instance of yourself. Complete the job below on your own, then reply with the final result only (no questions; make reasonable assumptions).\n\nJob: ${title}\n\n${str(i.instructions, 'instructions')}`,
      })
      ctx.loop
        .runConversation({ t: { ...t, mSessionId }, signal, child: true, effort: 'low', quiet: true, source: 'task' })
        .then((text) => ctx.tasks.finish(task.id, 'done', text || '(no output)'))
        .catch((e) => ctx.tasks.finish(task.id, signal.aborted ? 'cancelled' : 'failed', errMsg(e)))
      return `Started subagent task ${task.id} ("${title}"). You will receive its result as a new message when it finishes.`
    },
  },
]
