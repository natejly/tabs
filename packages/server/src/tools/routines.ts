import type { RoutineTrigger } from '@boathouse/protocol'
import { presentRoutineCreate, presentRoutineDelete, presentRoutineUpdate } from '../plugins/routines/present.js'
import { checkTrigger, triggerSchema } from '../plugins/routines/triggers.js'
import { pointerOnlyPrompt, POINTER_PROMPT_ERROR } from '../feel.js'
import { eventLine, quoted } from '../eventline.js'
import { kvGet, kvSet } from '../db.js'
import { MAX_ACTIVE_ROUTINES } from '../util.js'
import { S, str, botIdOf, type ToolCtx, type ToolDef } from './types.js'

const TZ = S('IANA timezone, e.g. America/New_York (defaults to the owner setting)')
const TRIGGER = {
  type: 'object',
  description:
    'What wakes it: {kind:"cron",cron} | {kind:"once",at:<future epoch ms>} | {kind:"webhook"} (owner copies the URL) | {kind:"plugin",pluginId,event,key?} e.g. google gmail.new_mail. Default: cron.',
  properties: {
    kind: { type: 'string', enum: ['cron', 'once', 'webhook', 'plugin'] },
    cron: S('For cron'), at: { type: 'number', description: 'For once: epoch milliseconds' },
    pluginId: S('For plugin'), event: S('For plugin'), key: S('For plugin: narrows the event, e.g. a Gmail label'),
  },
  required: ['kind'],
}
const UNTIL = { type: 'boolean', description: 'Watch: keep running on every trigger until you call routine_report with done:true' }
const trig = (v: unknown): RoutineTrigger | undefined => (v === undefined ? undefined : triggerSchema.parse(v))
const when = (r: { trigger: RoutineTrigger; state: string; nextRunAt: number | null }) =>
  r.state !== 'active' ? r.state : r.nextRunAt ? `next ${new Date(r.nextRunAt).toISOString()}` : 'on event'
const label = (t: RoutineTrigger) => (t.kind === 'cron' ? t.cron : t.kind === 'once' ? `once ${new Date(t.at).toISOString()}` : t.kind === 'plugin' ? `${t.pluginId}.${t.event}${t.key ? `[${t.key}]` : ''}` : 'webhook')
type GuardCtx = Pick<ToolCtx, 'ctx' | 't' | 'turn'>
const latestUser = (c: GuardCtx) => { const e = c.turn?.messageId ? c.ctx.tx.get(c.turn.messageId) : undefined; return e?.body.kind === 'user_message' ? e.body.text : c.ctx.tx.lastUserText(c.t.tAgentId) }
export const guard = (c: GuardCtx, p: string) => { if (pointerOnlyPrompt(p, latestUser(c))) throw new Error(POINTER_PROMPT_ERROR) }
/** Before the card: the owner must not approve an app event its plugin would then refuse. */
const checkEvent = (i: Record<string, unknown>, c: GuardCtx) => { const t = (i.trigger as { kind?: string } | undefined)?.kind === 'plugin' ? trig(i.trigger) : undefined; if (t) checkTrigger(c.ctx, t, '', { agentId: botIdOf(c.t), by: 'bot' }) }
const sid = (c: ToolCtx) => c.t.tSessionId || c.t.agent.currentSessionId

export { MAX_ACTIVE_ROUTINES } from '../util.js' // lives in the leaf util.js so plugins/claude-code/schedtools.ts need not import this file (it closes an import cycle through builtin.ts)

export const routineTools: ToolDef[] = [
  {
    name: 'routine_create',
    description:
      'Create a routine. When it fires, the prompt is sent to you as a new message. Write the prompt as a complete instruction to your future self. Use cron (5-field) for recurring work, or trigger for a one-shot time, a webhook or an app event. Set until:true to keep watching until you report done. Call routine_list first so you do not create a duplicate; afterwards tell the owner when it next runs (the result gives the time).',
    properties: { name: S('Short name'), prompt: S('What to do each time (omit for a plain reminder)'), reminder: S('Plain reminder only: the exact message to send the owner when it fires, written now ("Time to look for jobs."). Nothing runs at fire time; no prompt needed.'), cron: S('Cron expression, e.g. "0 9 * * 1-5"'), trigger: TRIGGER, until: UNTIL, timezone: TZ },
    required: ['name'],
    surface: 'automation_write',
    gateWhenTainted: true,
    gateWhenChatTainted: true,
    summary: (i) => {
      const k = (i.trigger as { kind?: string } | undefined)?.kind ?? 'cron'
      return `Create routine "${i.name}" (${k === 'cron' ? (i.cron ?? (i.trigger as { cron?: string } | undefined)?.cron ?? 'cron') : `${k} trigger`})`
    },
    present: presentRoutineCreate,
    undo(_i, output) {
      const id = /^Created routine (\S+?)\./.exec(output)?.[1]
      return id ? { label: 'Delete this routine', tool: 'routine_delete', input: { id } } : undefined
    },
    detail: (i) => `${i.name}\ntrigger: ${JSON.stringify(i.trigger ?? { kind: 'cron', cron: i.cron })}${i.until ? ' (watch until done)' : ''}${i.timezone ? ` (${i.timezone})` : ''}\n\n${i.reminder ? `reminder: ${i.reminder}` : i.prompt}`,
    // Before the approval card: the owner must not approve a prompt run() would then refuse (run() re-checks as defense in depth).
    async prepare(i, c) { if (!(typeof i.reminder === 'string' && i.reminder.trim()) && typeof i.prompt === 'string') guard(c, i.prompt); checkEvent(i, c); return i },
    async run(i, c) {
      const reminder = typeof i.reminder === 'string' && i.reminder.trim() ? i.reminder.trim().slice(0, 500) : undefined
      const prompt = reminder ? 'Reminder' : str(i.prompt, 'prompt')
      if (!reminder) guard(c, prompt)
      // E27: a soft cap so a runaway Bot cannot pile up schedules; pausing one frees a slot.
      if (c.ctx.scheduler.list(botIdOf(c.t)).filter((x) => x.state === 'active').length >= MAX_ACTIVE_ROUTINES) throw new Error(`This Bot already has ${MAX_ACTIVE_ROUTINES} active routines, the limit. Pause or delete one before creating another.`)
      const r = c.ctx.scheduler.create(botIdOf(c.t), {
        name: str(i.name, 'name'), prompt, reminder, reminderUntrusted: reminder && c.turn.tainted ? true : undefined, cron: typeof i.cron === 'string' ? i.cron : undefined,
        trigger: trig(i.trigger), until: i.until === true, timezone: typeof i.timezone === 'string' ? i.timezone : undefined,
      })
      eventLine(c.ctx, c.t.tAgentId, sid(c), `${r.until ? 'Started watch' : 'New routine'} ${quoted(r.name)}`, { kind: 'routine', id: r.id })
      return `Created routine ${r.id}. ${r.nextRunAt ? `Next run: ${new Date(r.nextRunAt).toISOString()}` : 'It runs when its trigger fires.'}`
    },
  },
  {
    name: 'routine_update',
    description: 'Change a routine (name, prompt, reminder text, cron, trigger, until, timezone) or pause/resume it.',
    properties: {
      id: S('Routine id'), name: S('New name'), prompt: S('New prompt'), reminder: S('New reminder text (reminder routines only)'), cron: S('New cron expression'), trigger: TRIGGER, until: UNTIL, timezone: TZ,
      paused: { type: 'boolean', description: 'true to pause, false to resume' },
    },
    required: ['id'],
    surface: 'automation_write',
    gateWhenTainted: true,
    gateWhenChatTainted: true,
    present: presentRoutineUpdate,
    // ponytail: only pause/resume is cheap to reverse; other edits have no prior-state snapshot.
    undo: (i) => typeof i.paused === 'boolean' && Object.keys(i).every((k) => k === 'id' || k === 'paused') ? { label: i.paused ? 'Resume routine' : 'Pause routine', tool: 'routine_update', input: { id: i.id, paused: !i.paused } } : undefined,
    summary: (i) => `Update routine ${i.id}`,
    async prepare(i, c) { if (typeof i.prompt === 'string') guard(c, i.prompt); checkEvent(i, c); return i },
    async run(i, c) {
      const mine = c.ctx.scheduler.get(str(i.id, 'id'))
      if (!mine || mine.agentId !== botIdOf(c.t)) throw new Error('No such routine')
      if (typeof i.prompt === 'string') guard(c, i.prompt)
      const wasUntil = !!mine.until
      const was = mine.state
      const reminder = typeof i.reminder === 'string' ? i.reminder.trim().slice(0, 500) || undefined : undefined
      const r = c.ctx.scheduler.update(mine.id, {
        name: typeof i.name === 'string' ? i.name : undefined,
        prompt: typeof i.prompt === 'string' ? i.prompt : undefined,
        reminder, reminderUntrusted: reminder ? c.turn.tainted : undefined,
        cron: typeof i.cron === 'string' ? i.cron : undefined,
        timezone: typeof i.timezone === 'string' ? i.timezone : undefined,
        paused: typeof i.paused === 'boolean' ? i.paused : undefined,
        trigger: trig(i.trigger), until: typeof i.until === 'boolean' ? i.until : undefined,
      })
      const verb = r.state !== was && typeof i.paused === 'boolean' ? (i.paused ? 'Paused routine' : 'Resumed routine') : i.until === true && !wasUntil ? 'Started watch' : 'Updated routine'
      eventLine(c.ctx, c.t.tAgentId, sid(c), `${verb} ${quoted(r.name)}`, { kind: 'routine', id: r.id })
      return `Updated routine ${r.id}. ${r.nextRunAt ? `Next run: ${new Date(r.nextRunAt).toISOString()}` : r.state === 'active' ? 'It runs when its trigger fires.' : `State: ${r.state}`}`
    },
  },
  {
    name: 'routine_delete',
    description: 'Delete a routine by id.',
    properties: { id: S('Routine id') },
    required: ['id'],
    surface: 'automation_write',
    gateWhenTainted: true,
    gateWhenChatTainted: true,
    present: presentRoutineDelete,
    summary: (i) => `Delete routine ${i.id}`,
    undo: (i, output) => output === 'Deleted' && typeof i.id === 'string' ? { label: 'Restore routine', tool: 'routine_restore', input: { id: i.id } } : undefined,
    async run(i, c) {
      const mine = c.ctx.scheduler.get(str(i.id, 'id'))
      if (!mine || mine.agentId !== botIdOf(c.t)) throw new Error('No such routine')
      kvSet(c.ctx.db, `routine_snapshot:${mine.id}`, JSON.stringify(mine)) // the inverse re-saves it whole
      c.ctx.scheduler.remove(mine.id)
      eventLine(c.ctx, c.t.tAgentId, sid(c), `Deleted routine ${quoted(mine.name)}`)
      return 'Deleted'
    },
  },
  {
    name: 'routine_restore',
    description: 'Put back a routine you just deleted (the Undo on routine_delete).',
    properties: { id: S('Routine id') },
    required: ['id'],
    surface: 'automation_write',
    gateWhenTainted: true,
    gateWhenChatTainted: true,
    summary: (i) => `Restore routine ${i.id}`,
    async run(i, c) {
      const id = str(i.id, 'id')
      const snap = kvGet(c.ctx.db, `routine_snapshot:${id}`)
      const r = snap ? JSON.parse(snap) : undefined
      if (!r || r.agentId !== botIdOf(c.t) || c.ctx.scheduler.get(id)) throw new Error('Nothing to restore')
      c.ctx.scheduler.put(r)
      return `Restored routine ${r.name}.`
    },
  },
  {
    name: 'routine_list',
    readOnly: true,
    description: 'List your routines with their schedules and next run times.',
    properties: {},
    required: [],
    summary: () => 'List routines',
    async run(_i, c) {
      const rs = c.ctx.scheduler.list(botIdOf(c.t)).filter((r) => !r.internal)
      return rs.length
        ? rs.map((r) => `${r.id} | ${r.name} | ${label(r.trigger)}${r.until ? ' | watch' : ''} (${r.timezone}) | ${when(r)}`).join('\n')
        : 'No routines.'
    },
  },
]

/** Offered only inside a triggered routine run (loop `extraTools`); never in the normal tool list. */
export const routineReportTool: ToolDef = {
  name: 'routine_report',
  plugin: 'routines',
  description:
    'Tell the owner something from this routine run. A triggered run is silent unless you call this. Call it only when the owner would want to know (a change, a decision, a blocker). For a watch, set done:true when the thing you were waiting for has happened. Write it as if speaking directly to the owner: short and plain, no meta narration ("Reminder delivered", "as you asked", "I can help right now" offers). It must also let your next run pick up from it (max 500 chars).',
  properties: { message: S('What the owner should know'), notify: { type: 'boolean', description: 'Also push to their phone (a short headline only)' }, done: { type: 'boolean', description: 'Watch finished: stop this routine' } },
  required: ['message'],
  summary: () => 'Report to the owner',
  async run(i, c) {
    if (!c.routine) throw new Error('routine_report only works inside a triggered routine run')
    // a routine fed by a plugin (the daily brief) writes a screenful, not a status line
    const max = (c.ctx.scheduler.get(c.routine.id) as { feed?: string } | undefined)?.feed ? 2000 : 500
    return c.ctx.triggers.report(c, { message: str(i.message, 'message').slice(0, max), notify: i.notify === true, done: i.done === true })
  },
}
