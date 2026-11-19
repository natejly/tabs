import type { Presentation, RoutineTrigger } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { ToolDef } from '../../tools/types.js'
import { scheduleWords } from './words.js'

const first = (s: unknown) => String(s ?? '').split('\n')[0]
const trigOf = (i: Record<string, unknown>): RoutineTrigger | undefined =>
  i.trigger && typeof i.trigger === 'object' ? (i.trigger as RoutineTrigger) : typeof i.cron === 'string' && i.cron ? { kind: 'cron', cron: i.cron } : undefined

export const presentRoutineCreate: NonNullable<ToolDef['present']> = async (_ctx, i): Promise<Presentation> => {
  const t = trigOf(i)
  const fields = [{ label: 'Name', value: String(i.name ?? '') }, typeof i.reminder === 'string' && i.reminder.trim() ? { label: 'Reminder', value: first(i.reminder) } : { label: 'Prompt', value: first(i.prompt) }]
  if (typeof i.timezone === 'string') fields.push({ label: 'Timezone', value: i.timezone })
  if (i.until === true) fields.push({ label: 'Keeps running', value: 'Until the Bot reports it is done' })
  return { title: 'Create a routine?', ...(t ? { summary: scheduleWords(t) } : {}), fields }
}

function existing(ctx: Ctx, i: Record<string, unknown>): { label: string; value: string } {
  const id = String(i.id ?? '')
  const r = ctx.scheduler.get(id)
  return { label: 'Routine', value: r ? r.name : `Not found: ${id}` }
}

export const presentRoutineUpdate: NonNullable<ToolDef['present']> = async (ctx, i): Promise<Presentation> => {
  const t = trigOf(i)
  const fields = [existing(ctx, i)]
  if (typeof i.name === 'string') fields.push({ label: 'New name', value: i.name })
  if (typeof i.reminder === 'string') fields.push({ label: 'New reminder', value: first(i.reminder) })
  if (typeof i.prompt === 'string') fields.push({ label: 'New prompt', value: first(i.prompt) })
  if (typeof i.paused === 'boolean') fields.push({ label: 'State', value: i.paused ? 'Pause it' : 'Resume it' })
  return { title: 'Change a routine?', ...(t ? { summary: `New schedule: ${scheduleWords(t)}` } : {}), fields }
}

export const presentRoutineDelete: NonNullable<ToolDef['present']> = async (ctx, i): Promise<Presentation> => {
  const r = ctx.scheduler.get(String(i.id ?? ''))
  return { title: 'Delete a routine?', ...(r ? { summary: scheduleWords(r.trigger) } : {}), fields: [existing(ctx, i)] }
}
