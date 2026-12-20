import type { Ctx } from '../../ctx.js'
import { S, str, botIdOf, type ToolDef } from '../../tools/types.js'

/** A standing outcome: the record keyed by the id of the routine that checks it. */
export interface Outcome { id: string; agentId: string; goal: string; check: string }
const outcomes = (ctx: Ctx) => ctx.store<Outcome>('outcomes')

/** A Bot's outcomes whose routine still exists; records of deleted routines are dropped here. */
export function liveOutcomes(ctx: Ctx, agentId: string): Outcome[] {
  return outcomes(ctx).list(agentId).filter((o) => ctx.scheduler.get(o.id) ? true : (outcomes(ctx).del(o.id), false))
}

const name = (goal: string) => `Outcome: ${goal}`.slice(0, 100)
const promptOf = (o: Outcome) =>
  `You own this outcome: ${o.goal}\nCheck: ${o.check}\nRun the check. Fix what is in scope and verify the fix. Record what you learned with memory_note if you have it. If the check missed something, tighten it with outcome_update {id: "${o.id}", check}. If everything is healthy, reply NO_REPLY; otherwise report with routine_report.`

export const outcomeContext = (ctx: Ctx, agentId: string): string | undefined => {
  const os = liveOutcomes(ctx, agentId)
  return os.length ? `Outcomes you own (checked on a schedule):\n${os.map((o) => `- ${o.goal} [check: ${o.check}] (${o.id})`).join('\n')}` : undefined
}

export const outcomeTools: ToolDef[] = [
  {
    name: 'outcome_set',
    description: 'Own a standing outcome ("keep the app crash-free"): a routine that runs a check against it, fixes what is in scope and tightens the check over time. Default: every morning.',
    properties: { goal: S('The outcome to keep true'), check: S('How to verify it right now (a command, query or inspection)'), cron: S('Cron expression (default every morning, 0 8 * * *)') },
    required: ['goal', 'check'],
    surface: 'automation_write',
    gateWhenTainted: true,
    gateWhenChatTainted: true,
    summary: (i) => `Own outcome "${i.goal}"`,
    detail: (i) => `${i.goal}\ncheck: ${i.check}\ncron: ${i.cron ?? '0 8 * * *'}`,
    async run(i, c) {
      const o: Outcome = { id: '', agentId: botIdOf(c.t), goal: str(i.goal, 'goal').trim().slice(0, 300), check: str(i.check, 'check').trim().slice(0, 1000) }
      const r = c.ctx.scheduler.create(o.agentId, { name: name(o.goal), prompt: '-', isolated: true, cron: typeof i.cron === 'string' && i.cron.trim() ? i.cron : '0 8 * * *' })
      o.id = r.id
      c.ctx.scheduler.update(r.id, { prompt: promptOf(o) })
      outcomes(c.ctx).put(o)
      return `Outcome ${r.id} set. Next check: ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'on its trigger'}`
    },
  },
  {
    name: 'outcome_update',
    description: 'Change an outcome\'s goal or check (also rewrites its routine prompt). Use it to tighten a check that missed something.',
    properties: { id: S('Outcome id'), goal: S('New goal'), check: S('New check') },
    required: ['id'],
    surface: 'automation_write',
    gateWhenTainted: true,
    gateWhenChatTainted: true,
    summary: (i) => `Update outcome ${i.id}`,
    async run(i, c) {
      const o = liveOutcomes(c.ctx, botIdOf(c.t)).find((x) => x.id === str(i.id, 'id'))
      if (!o) throw new Error('No such outcome')
      if (typeof i.goal === 'string' && i.goal.trim()) o.goal = i.goal.trim().slice(0, 300)
      if (typeof i.check === 'string' && i.check.trim()) o.check = i.check.trim().slice(0, 1000)
      c.ctx.scheduler.update(o.id, { name: name(o.goal), prompt: promptOf(o) })
      outcomes(c.ctx).put(o)
      return `Updated outcome ${o.id}.`
    },
  },
  {
    name: 'outcome_list',
    readOnly: true,
    description: 'List the outcomes you own with their checks.',
    properties: {},
    required: [],
    summary: () => 'List outcomes',
    async run(_i, c) {
      const os = liveOutcomes(c.ctx, botIdOf(c.t))
      return os.length ? os.map((o) => `${o.id}: ${o.goal} [check: ${o.check}]`).join('\n') : 'No outcomes.'
    },
  },
]
