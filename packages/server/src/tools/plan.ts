import type { PlanItem, PlanStatus } from '@grokbot/protocol'
import { loadCheckpoint, nextStep, saveCheckpoint, stepsFrom, stuck, toPlanItems } from '../checkpoint.js'
import { S, type ToolDef } from './types.js'

const STATUSES: PlanStatus[] = ['pending', 'in_progress', 'completed', 'cancelled']
export const MAX_PLAN_ITEMS = 50

/** L5: replaces the whole list; one plan card per turn, updated in place. */
export const planTools: ToolDef[] = [
  {
    name: 'todo_write',
    description:
      'Write your plan for a task with 3 or more steps: the full list every time (it replaces the previous list). Keep exactly one item in_progress, mark items completed as you finish them, cancelled if dropped. Optional id and dependsOn (ids this step waits on). Omit dependsOn on every item to run the list in order. The owner sees it live, and it is kept so a stopped run continues at the first unfinished step.',
    properties: {
      todos: {
        type: 'array',
        description: 'The complete list',
        items: {
          type: 'object',
          properties: {
            content: S('What to do, one short line'),
            status: { type: 'string', enum: STATUSES },
            id: S('Stable id, short. Optional'),
            dependsOn: { type: 'array', items: { type: 'string' }, description: 'Ids that must be completed first' },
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
      const raw = i.todos
      if (!Array.isArray(raw) || raw.length > MAX_PLAN_ITEMS) throw new Error(`todo_write failed because "todos" must be a list of at most ${MAX_PLAN_ITEMS} items. Send the full list again.`)
      const todos: PlanItem[] = raw.map((x, n) => {
        const o = (x ?? {}) as Record<string, unknown>
        const content = typeof o.content === 'string' ? o.content.trim().slice(0, 300) : ''
        if (!content || !STATUSES.includes(o.status as PlanStatus)) throw new Error(`todo_write failed because item ${n + 1} needs a "content" and a status of ${STATUSES.join(', ')}. Fix it and send the full list again.`)
        const id = typeof o.id === 'string' ? o.id : undefined
        const dependsOn = Array.isArray(o.dependsOn) ? o.dependsOn.filter((d): d is string => typeof d === 'string') : undefined
        const result = typeof o.result === 'string' ? o.result : undefined
        return { content, status: o.status as PlanStatus, ...(id ? { id } : {}), ...(dependsOn ? { dependsOn } : {}), ...(result ? { result } : {}) }
      })
      const steps = stepsFrom(todos)
      if (new Set(steps.map((s) => s.id)).size !== steps.length) throw new Error('todo_write failed because two steps share an id. Give each step its own id and send the full list again.')
      const known = new Set(steps.map((s) => s.id))
      const missing = steps.flatMap((s) => s.dependsOn.filter((d) => !known.has(d)).map((d) => `${s.id} depends on ${d}`))
      if (missing.length) throw new Error(`todo_write failed because ${missing[0]}, which is not a step id. Fix dependsOn and send the full list again.`)
      if (stuck(steps)) throw new Error('todo_write failed because the steps wait on each other. Fix dependsOn and send the full list again.')
      const { turn, ctx, t } = c
      const prevCp = loadCheckpoint(ctx.db, t.agent.id)
      if (prevCp && prevCp.sessionId === t.mSessionId) {
        for (const s of steps) {
          const old = prevCp.todos.find((x) => x.id === s.id)
          if (old?.result && !s.result) s.result = old.result
        }
      }
      const stored = toPlanItems(steps)
      if (!turn.quiet || t.sideSessionId) {
        const prev = turn.planEntryId && ctx.tx.get(turn.planEntryId)
        if (prev) ctx.tx.update(prev.entryId, { todos: stored })
        else turn.planEntryId = ctx.tx.add(t.tAgentId, t.sideSessionId ?? t.tSessionId, { kind: 'plan', todos: stored }, t.author).entryId
      }
      saveCheckpoint(ctx.db, t.agent.id, { sessionId: t.mSessionId, source: c.source, todos: steps, effects: prevCp && prevCp.sessionId === t.mSessionId ? prevCp.effects : [] })
      const done = steps.filter((x) => x.status === 'completed').length
      const nxt = nextStep(steps)
      return `Plan updated: ${done}/${steps.length} done.${nxt ? ` Next: ${nxt.id} ${nxt.content}.` : ''}`
    },
  },
]
