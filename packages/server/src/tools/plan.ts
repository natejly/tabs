import { loadCheckpoint, nextStep, saveCheckpoint, stepsFrom } from '../checkpoint.js'
import { eventLine, quoted } from '../eventline.js'
import { S, type ToolCtx, type ToolDef } from './types.js'
import { PLAN_PARALLEL_CAP, applyPlan, formatPlan } from './planDag.js'

const STATUSES = ['pending', 'in_progress', 'completed', 'cancelled', 'failed']

/** Collapse consecutive same-kind task events into one summary line; single items use the original phrasing. */
function noteTodos(c: ToolCtx, prev: { id?: string; content: string; status: string }[] | undefined, next: { id: string; content: string; status: string }[]): void {
  if (c.turn.quiet) return
  const before = new Map((prev ?? []).map((t, i) => [t.id ?? String(i + 1), t]))
  const session = c.t.tSessionId || c.t.agent.currentSessionId
  const created: string[] = []
  const completed: string[] = []
  const known = new Set((prev ?? []).map((t) => t.content))
  const noted = (c.turn.doneNoted ??= new Set())
  for (const t of next) {
    const old = before.get(t.id) ?? (prev ?? []).find((p) => p.content === t.content)
    if (!known.has(t.content)) created.push(t.content)
    else if (old && old.status !== 'completed' && t.status === 'completed' && !noted.has(t.content)) { completed.push(t.content); noted.add(t.content) }
  }
  const emit = (items: string[], singular: (s: string) => string, plural: (n: number, first: string) => string) => {
    if (!items.length) return
    if (items.length === 1) {
      eventLine(c.ctx, c.t.tAgentId, session, singular(items[0]!), { kind: 'todo' })
    } else {
      const summary = plural(items.length, items[0]!)
      eventLine(c.ctx, c.t.tAgentId, session, summary, { kind: 'todo' }, items.map(quoted))
    }
  }
  emit(created,
    (s) => `New task ${quoted(s)}`,
    (n) => `Added ${n} tasks`,
  )
  emit(completed,
    (s) => `Completed task ${quoted(s)}`,
    (n) => `Completed ${n} tasks`,
  )
}

/** L5: replaces the whole list; one plan card per turn, updated in place. */
export const planTools: ToolDef[] = [
  {
    name: 'todo_write',
    description:
      `Replace the whole task list (the owner sees it in the side panel). Follow the todo rules in your instructions: dependsOn, order, at most ${PLAN_PARALLEL_CAP} at once, Waiting versus Blocked, and resume at the first unfinished step. Cycles and unknown ids are rejected. Set a failed item back to pending to retry it; downstream items return to Waiting. Never mark an item completed while tests fail, the work is partial, or an error is unresolved: keep it in_progress and add an item for the blocker.`,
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
      // A later turn that keeps working the same plan updates its card in place (it used to add a second card and leave the first showing old steps).
      if (!turn.planEntryId) {
        const open = [...ctx.tx.page(t.tAgentId, undefined, 200, t.sideSessionId ?? t.tSessionId)].reverse().find((e) => e.body.kind === 'plan')
        if (open?.body.kind === 'plan' && !open.body.replan && open.body.todos.some((x) => x.status === 'pending' || x.status === 'in_progress')) turn.planEntryId = open.entryId
      }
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
        if (stored?.body.kind === 'plan') ctx.tx.update(stored.entryId, { todos: result.todos, ...(stored.body.stopped && !c.signal.aborted ? { stopped: false } : {}) }) // a live write after a resume un-stops the card; a stale one from an aborted run does not
        else turn.planEntryId = ctx.tx.add(t.tAgentId, t.sideSessionId ?? t.tSessionId, { kind: 'plan', todos: result.todos }, t.author).entryId
      }
      // Owner-approved when the Build click ran this (runOwnerTool); a model call keeps an earlier approval of this chat, never creates one.
      const approvedBy = c.authorizedBy === 'owner' || same?.approvedBy === 'owner' ? 'owner' as const : undefined
      // One slot per agent: a delegated worker shares the parent's agent id and must not overwrite the chat's plan.
      if (!c.isChild) saveCheckpoint(ctx.db, t.agent.id, { sessionId: t.mSessionId, source: c.source, ...(approvedBy ? { approvedBy } : {}), todos: steps, effects: same ? same.effects : [] })
      // Use checkpoint todos as prev fallback so a continuation turn doesn't re-emit "Added N tasks" for identical tasks.
      noteTodos(c, prev ?? same?.todos, result.todos)
      const nxt = nextStep(steps)
      return formatPlan(result) + (nxt ? `\nNext: ${nxt.id} ${nxt.content}.` : '')
    },
  },
]
