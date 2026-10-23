import type { PlanItem, PlanStatus } from '@boathouse/protocol'
import { S, type ToolDef } from './types.js'

const STATUSES: PlanStatus[] = ['pending', 'in_progress', 'completed', 'cancelled']
export const MAX_PLAN_ITEMS = 50

/** L5: replaces the whole list; one plan card per turn, updated in place. */
export const planTools: ToolDef[] = [
  {
    name: 'todo_write',
    description:
      'Write your plan for a task with 3 or more steps: the full list every time (it replaces the previous list). Keep exactly one item in_progress, mark items completed as you finish them, cancelled if dropped. The owner sees it live.',
    properties: {
      todos: {
        type: 'array',
        description: 'The complete list',
        items: {
          type: 'object',
          properties: { content: S('What to do, one short line'), status: { type: 'string', enum: STATUSES } },
          required: ['content', 'status'],
          additionalProperties: false,
        },
      },
    },
    required: ['todos'],
    summary: () => 'Update plan',
    async run(i, c) {
      const raw = i.todos
      if (!Array.isArray(raw) || raw.length > MAX_PLAN_ITEMS) throw new Error(`todo_write failed because "todos" must be a list of at most ${MAX_PLAN_ITEMS} items. Send the full list again.`)
      const todos: PlanItem[] = raw.map((x, n) => {
        const o = (x ?? {}) as Record<string, unknown>
        const content = typeof o.content === 'string' ? o.content.trim().slice(0, 300) : ''
        if (!content || !STATUSES.includes(o.status as PlanStatus)) throw new Error(`todo_write failed because item ${n + 1} needs a "content" and a status of ${STATUSES.join(', ')}. Fix it and send the full list again.`)
        return { content, status: o.status as PlanStatus }
      })
      const { turn, ctx, t } = c
      if (!turn.quiet || t.sideSessionId) {
        const prev = turn.planEntryId && ctx.tx.get(turn.planEntryId)
        if (prev) ctx.tx.update(prev.entryId, { todos })
        else turn.planEntryId = ctx.tx.add(t.tAgentId, t.sideSessionId ?? t.tSessionId, { kind: 'plan', todos }, t.author).entryId
      }
      const done = todos.filter((x) => x.status === 'completed').length
      return `Plan updated: ${done}/${todos.length} done.`
    },
  },
]
