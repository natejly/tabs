import { loadCheckpoint, nextStep, saveCheckpoint, stepsFrom } from '../checkpoint.js'
import { S, type ToolDef } from './types.js'
import { PLAN_PARALLEL_CAP, applyPlan, formatPlan } from './planDag.js'

const STATUSES = ['pending', 'in_progress', 'completed', 'cancelled', 'failed']

/** L5: replaces the whole list; one plan card per turn, updated in place. */
export const planTools: ToolDef[] = [
  {
    name: 'todo_write',
    description:
      `Replace the task list. Each item may set id and dependsOn (ids that must be completed first; id defaults to s1, s2, ...). Omit dependsOn on every item to run the list in order. Cycles and unknown ids are rejected. An item can be in_progress only when every dependency is completed, and at most ${PLAN_PARALLEL_CAP} independent ready items run at once, started in list order. Mark an item completed, failed, or cancelled. A failed or cancelled item fails everything downstream (those items are Failed), naming that item. An item whose dependencies are not finished is Waiting. Blocked is not a dependency state. Set a failed item back to pending to retry it; its downstream items return to Waiting. The list is kept so a stopped run continues at the first unfinished step. The owner sees it in the side panel, not in the chat.`,
    properties: {
      todos: {
        type: 'array',
        description: 'The complete list',
        items: {
          type: 'object',
          properties: {
            id: S('Stable id. Defaults to s1, s2, ... Referenced by dependsOn.'),
            content: S('What to do, one short line'),
            status: { type: 'string', enum: STATUSES },
            dependsOn: { type: 'array', items: { type: 'string' }, description: 'Ids that must be completed first. Omit on every item to run in order.' },
            reason: S('Why this item failed, when you mark it failed'),
            result: S('What a finished step produced, when you have it'),
          },
          required: ['content', 'status'],
          additionalProperties: false,
        },
      },
    },
    required: ['todos'],
    summary: () => 'Update plan',
    async run(i, c) {
      const { turn, ctx, t } = c
      const stored = turn.planEntryId ? ctx.tx.get(turn.planEntryId) : undefined
      const prev = stored?.body.kind === 'plan' ? stored.body.todos : undefined
      const prevCp = loadCheckpoint(ctx.db, t.agent.id)
      const same = prevCp && prevCp.sessionId === t.mSessionId ? prevCp : undefined
      const result = applyPlan(i.todos, prev)
      if (same) {
        for (const todo of result.todos) {
          const old = same.todos.find((x) => x.id === todo.id)
          if (old?.result && !todo.result) todo.result = old.result
        }
      }
      const steps = stepsFrom(result.todos)
      if (!turn.quiet || t.sideSessionId) {
        if (stored?.body.kind === 'plan') ctx.tx.update(stored.entryId, { todos: result.todos })
        else turn.planEntryId = ctx.tx.add(t.tAgentId, t.sideSessionId ?? t.tSessionId, { kind: 'plan', todos: result.todos }, t.author).entryId
      }
      saveCheckpoint(ctx.db, t.agent.id, { sessionId: t.mSessionId, source: c.source, todos: steps, effects: same ? same.effects : [] })
      const nxt = nextStep(steps)
      return formatPlan(result) + (nxt ? `\nNext: ${nxt.id} ${nxt.content}.` : '')
    },
  },
]
