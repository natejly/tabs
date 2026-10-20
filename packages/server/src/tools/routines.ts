import { S, str, type ToolDef } from './types.js'

const TZ = S('IANA timezone, e.g. America/New_York (defaults to the owner setting)')

export const routineTools: ToolDef[] = [
  {
    name: 'routine_create',
    description:
      'Create a recurring routine. When it fires, the prompt is sent to you as a new message. Write the prompt as a complete instruction to your future self. cron is a standard 5-field cron expression.',
    properties: { name: S('Short name'), prompt: S('What to do each time'), cron: S('Cron expression, e.g. "0 9 * * 1-5"'), timezone: TZ },
    required: ['name', 'prompt', 'cron'],
    surface: 'automation_write',
    summary: (i) => `Create routine "${i.name}" (${i.cron})`,
    detail: (i) => `${i.name}\ncron: ${i.cron}${i.timezone ? ` (${i.timezone})` : ''}\n\n${i.prompt}`,
    async run(i, c) {
      const r = c.ctx.scheduler.create(c.t.tAgentId, {
        name: str(i.name, 'name'), prompt: str(i.prompt, 'prompt'), cron: str(i.cron, 'cron'),
        timezone: typeof i.timezone === 'string' ? i.timezone : undefined,
      })
      return `Created routine ${r.id}. Next run: ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'none'}`
    },
  },
  {
    name: 'routine_update',
    description: 'Change a routine (name, prompt, cron, timezone) or pause/resume it.',
    properties: {
      id: S('Routine id'), name: S('New name'), prompt: S('New prompt'), cron: S('New cron expression'), timezone: TZ,
      paused: { type: 'boolean', description: 'true to pause, false to resume' },
    },
    required: ['id'],
    surface: 'automation_write',
    summary: (i) => `Update routine ${i.id}`,
    async run(i, c) {
      const mine = c.ctx.scheduler.get(str(i.id, 'id'))
      if (!mine || mine.agentId !== c.t.tAgentId) throw new Error('No such routine')
      const r = c.ctx.scheduler.update(mine.id, {
        name: typeof i.name === 'string' ? i.name : undefined,
        prompt: typeof i.prompt === 'string' ? i.prompt : undefined,
        cron: typeof i.cron === 'string' ? i.cron : undefined,
        timezone: typeof i.timezone === 'string' ? i.timezone : undefined,
        paused: typeof i.paused === 'boolean' ? i.paused : undefined,
      })
      return `Updated routine ${r.id}. Next run: ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'none (paused)'}`
    },
  },
  {
    name: 'routine_delete',
    description: 'Delete a routine by id.',
    properties: { id: S('Routine id') },
    required: ['id'],
    surface: 'automation_write',
    summary: (i) => `Delete routine ${i.id}`,
    async run(i, c) {
      const mine = c.ctx.scheduler.get(str(i.id, 'id'))
      if (!mine || mine.agentId !== c.t.tAgentId) throw new Error('No such routine')
      c.ctx.scheduler.remove(mine.id)
      return 'Deleted'
    },
  },
  {
    name: 'routine_list',
    description: 'List your routines with their schedules and next run times.',
    properties: {},
    required: [],
    summary: () => 'List routines',
    async run(_i, c) {
      const rs = c.ctx.scheduler.list(c.t.tAgentId)
      return rs.length
        ? rs.map((r) => `${r.id} | ${r.name} | ${r.cron} (${r.timezone}) | ${r.paused ? 'paused' : `next ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : '?'}`}`).join('\n')
        : 'No routines.'
    },
  },
]
