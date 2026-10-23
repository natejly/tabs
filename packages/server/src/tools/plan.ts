import type { ToolDef } from './types.js'
import { S } from './types.js'
import { PLAN_PARALLEL_CAP, applyPlan, formatPlan } from './planDag.js'

const STATUSES = ['pending', 'in_progress', 'completed', 'cancelled', 'failed']

/** L5: replaces the whole list; one plan card per turn, updated in place. */
export const planTools: ToolDef[] = [
  {
    name: 'todo_write',
    description:
      `Replace the task list. Each item may set id and dependsOn (ids that must be completed first; id defaults to the 1-based position). Cycles and unknown ids are rejected. An item can be in_progress only when every dependency is completed, and at most ${PLAN_PARALLEL_CAP} run at once: ready items are started in list order up to that cap. Mark an item completed, failed, or cancelled. A failed or cancelled item fails everything downstream, naming that item. Set a failed item back to pending to retry it; its downstream items return to pending. The owner sees the list live.`,
    properties: {
      todos: {
        type: 'array',
        description: 'The complete list',
        items: {
          type: 'object',
          properties: {
            id: S('Stable id. Defaults to the 1-based position. Referenced by dependsOn.'),
            content: S('What to do, one short line'),
            status: { type: 'string', enum: STATUSES },
            dependsOn: { type: 'array', items: { type: 'string' }, description: 'Ids that must be completed first' },
            reason: S('Why this item failed, when you mark it failed'),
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
      const result = applyPlan(i.todos, prev)
      if (!turn.quiet || t.sideSessionId) {
        if (stored?.body.kind === 'plan') ctx.tx.update(stored.entryId, { todos: result.todos })
        else turn.planEntryId = ctx.tx.add(t.tAgentId, t.sideSessionId ?? t.tSessionId, { kind: 'plan', todos: result.todos }, t.author).entryId
      }
      return formatPlan(result)
    },
  },
]
