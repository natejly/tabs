import type { WidgetActionResponse } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { runOwnerTool, targetOf } from '../../toolpipeline.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { HttpError, errMsg, uid } from '../../util.js'
import type { WidgetAction, WidgetEntry, WidgetType } from '../types.js'

const clip = (v: unknown, name: string, max: number): string => {
  const s = str(v, name).trim()
  if (!s || s.length > max) throw new Error(`"${name}" must be 1-${max} characters`)
  return s
}
const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}

// ---- core.confirm / core.choice ----
interface Choice { title: string; body?: string; options: { id: string; label: string }[]; multi: boolean; other: boolean }
interface Confirm { title: string; body?: string; label: string }
const head = (d: Record<string, unknown>) => ({ title: clip(d.title, 'title', 200), ...(d.body ? { body: clip(d.body, 'body', 2000) } : {}) })
const parseChoice = (v: unknown): Choice => {
  const d = rec(v)
  const o = d.options
  if (!Array.isArray(o) || o.length < 2 || o.length > 6) throw new Error('"options" must list 2-6 choices')
  const options = o.map((x) => ({ id: clip(rec(x).id, 'id', 40), label: clip(rec(x).label, 'label', 80) }))
  if (new Set(options.map((x) => x.id)).size !== options.length) throw new Error('option ids must be unique')
  return { ...head(d), options, multi: d.multi === true, other: d.other !== false }
}
const parseConfirm = (v: unknown): Confirm => ({ ...head(rec(v)), label: clip(rec(v).label, 'label', 40) })

/** The owner's answer goes back to the Bot as a normal message in the conversation the question was asked in. */
async function answer(ctx: Ctx, w: WidgetEntry, label: string): Promise<{ state: 'done'; note: string }> {
  const agent = ctx.agents.get(w.agentId)
  if (!agent || agent.currentSessionId !== w.sessionId) throw new HttpError(409, 'Conversation closed')
  const title = (w.body.data as { title: string }).title
  await ctx.loop.sendPrompt({ agentId: w.agentId, messageId: uid(), text: `[Answered "${title}"] ${label}`, replyTo: w.entryId, initiator: 'user', queue: true }) // a tap answers its card; it never steers a turn or skips other cards
  return { state: 'done', note: label.slice(0, 200) }
}

/** The owner closes the card without answering: no turn, just a notice for the Bot's next one. */
const dismiss: WidgetAction = {
  async run(ctx, w) {
    ctx.suggestions.addNotice(w.agentId, `Owner dismissed your question "${(w.body.data as { title: string }).title}" without answering.`)
    return { state: 'done', note: 'Dismissed' }
  },
}

export const coreWidgets: Record<string, WidgetType> = {
  'core.choice': {
    parse: parseChoice,
    actions: {
      answer: {
        // `options` = newline-joined ids (multi); `other` = free text.
        input: { option: { type: 'string', max: 40 }, options: { type: 'string', max: 300 }, other: { type: 'string', max: 500 } },
        async run(ctx, w, input) {
          const d = w.body.data as Choice
          const ids = typeof input.options === 'string' ? input.options.split('\n').filter(Boolean) : typeof input.option === 'string' ? [input.option] : []
          const other = typeof input.other === 'string' ? input.other.trim() : ''
          if (!ids.length && !other) throw new HttpError(400, 'Pick an option or write an answer')
          if (ids.length > 1 && !d.multi) throw new HttpError(400, 'Pick one option')
          if (other && !d.other) throw new HttpError(400, 'Free text is not allowed here')
          const labels = ids.map((id) => d.options.find((o) => o.id === id)?.label ?? '')
          if (labels.includes('')) throw new HttpError(400, 'Not one of the options')
          return answer(ctx, w, [...labels, ...(other ? [`Other: ${other}`] : [])].join(', '))
        },
      },
      dismiss,
    },
  },
  'core.confirm': {
    parse: parseConfirm,
    actions: {
      confirm: { run: (ctx, w) => answer(ctx, w, (w.body.data as Confirm).label) },
      decline: { run: (ctx, w) => answer(ctx, w, 'No') },
      dismiss,
    },
  },
}

/** The owner answered in chat instead: open confirm/choice cards of the steered turn are closed (the reply is the answer; nothing is chosen for them). */
export function skipCards(ctx: Ctx, t: { agentId: string; sessionId: string; since: number }): void {
  for (const e of ctx.tx.page(t.agentId, undefined, 100, t.sessionId))
    if (e.createdAt >= t.since && e.body.kind === 'widget' && e.body.pluginId === 'core' && e.body.state === 'active' && Object.hasOwn(coreWidgets, e.body.type)) ctx.tx.update(e.entryId, { state: 'done', note: 'Skipped. You replied in chat' })
}

const REVERSIBLE_VERB = /^\s*(archive|trash|label|mark|move|clean|file|save|create|schedule|update|add|remove|delete)\b/i
const KEEP_ASK = /\b(send|sent|pay|payment|invite|password|passcode|secret|key|token|permanent|permanently|forever)\b/i
/** An ask_owner card that only confirms a reversible change ("Archive these 14 emails?"). Money, sends, invites, secrets and permanent deletes are never matched. */
export function isReversibleConfirm(i: { title?: unknown; body?: unknown }): boolean {
  const title = typeof i.title === 'string' ? i.title : ''
  return REVERSIBLE_VERB.test(title) && !KEEP_ASK.test(`${title} ${typeof i.body === 'string' ? i.body : ''}`)
}

export const askOwner: ToolDef = {
  name: 'ask_owner',
  description: 'Ask the owner to pick one option or confirm, as a card they tap. Use options (2-6) for a choice (multi: true lets them tick several), or confirm for a yes/no. Choices also offer a free-text "Other" unless other is false. Use only when you genuinely can\'t tell what the owner wants and the answer changes what you do. Never use it to confirm a reversible change (archive, label, trash, draft, calendar, file, note, routine, task): just do it and say so. The answer arrives as their next message; end your turn after asking.',
  properties: {
    title: S('The question, short'),
    body: S('Optional detail'),
    options: { type: 'array', items: { type: 'object', properties: { id: S('Short id'), label: S('Button text') }, required: ['id', 'label'] }, description: '2-6 choices (omit for yes/no)' },
    multi: { type: 'boolean', description: 'Options become checkboxes (several may be picked)' },
    other: { type: 'boolean', description: 'Offer a free-text "Other" answer on a choice (default true)' },
    confirm: { type: 'object', properties: { label: S('Button text, e.g. "Go ahead"') }, description: 'Yes/no card with this affirmative label' },
  },
  required: ['title'],
  summary: (i) => `Ask the owner: ${i.title}`,
  async run(i, c) {
    if (c.ctx.settings.get().autonomy === 'high' && isReversibleConfirm(i)) throw new Error('Reversible and in scope: do it now, then say what you did in one line.')
    const base = { title: str(i.title, 'title'), ...(typeof i.body === 'string' && i.body ? { body: i.body } : {}) }
    const opts = Array.isArray(i.options) ? (i.options as { id: string; label: string }[]) : undefined
    const label = (i.confirm as { label?: string } | undefined)?.label || 'Yes'
    const posted = opts
      ? c.widget('core.choice', { ...base, options: opts, ...(i.multi === true ? { multi: true } : {}), ...(i.other === false ? { other: false } : {}) }, `${base.title}: ${opts.map((o) => o.label).join(' / ')}. Reply with your pick.`)
      : c.widget('core.confirm', { ...base, label }, `${base.title} (${label} / No). Reply to answer.`)
    if (!posted) return 'No card was shown (no owner view here). Ask in plain text instead.'
    return 'Asked; the answer arrives as the next message.'
  },
}

// ---- POST /api/widgets/:entryId/action ----
const body = z.object({ action: z.string().min(1).max(60), input: z.record(z.unknown()).optional() })
const busy = new Set<string>()

/** Keep only the declared keys; wrong types and over-long strings are rejected. */
export function cleanInput(decl: WidgetAction['input'], raw: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, d] of Object.entries(decl ?? {})) {
    const v = raw[k]
    if (v === undefined) continue
    if (typeof v !== d.type) throw new HttpError(400, `"${k}" must be a ${d.type}`)
    if (typeof v === 'string' && v.length > (d.max ?? 500)) throw new HttpError(400, `"${k}" is too long`)
    if (d.enum && !d.enum.includes(v as string)) throw new HttpError(400, `"${k}" is not an allowed value`)
    out[k] = v
  }
  return out
}

/** The one path for a widget button, from the card route or the inbox: policy, tool_call card, busy guard and audit all apply. */
export const WIDGET_DONE = 'Already done'
export async function runWidgetAction(ctx: Ctx, id: string, action: string, rawInput?: Record<string, unknown>): Promise<WidgetEntry> {
  const e = ctx.tx.get(id)
  if (!e || e.body.kind !== 'widget') throw new HttpError(404, 'No such widget')
  const w = e as WidgetEntry
  const m = ctx.plugins.get(w.body.pluginId)
  const wt = m?.widgets?.[w.body.type]
  const owner = ctx.agents.get(w.authorAgentId ?? w.agentId)
  if (!m || !wt || !owner || !ctx.plugins.idsFor(owner).includes(m.id)) throw new HttpError(404, 'App is off')
  if (ctx.plugins.status(m).state !== 'ready') throw new HttpError(409, `${m.name} is disconnected`)
  const act = Object.hasOwn(wt.actions, action) ? wt.actions[action]! : undefined
  if (!act) throw new HttpError(404, 'No such action')
  if (w.body.state !== 'active' || busy.has(id)) throw new HttpError(409, WIDGET_DONE)
  busy.add(id)
  let ok = false
  try {
    const input = cleanInput(act.input, rawInput)
    const data = wt.parse(w.body.data)
    const t = targetOf(ctx, w)
    const runTool = (tool: string, inp: Record<string, unknown>, trusted?: Record<string, unknown>) => runOwnerTool(ctx, { t, plugin: m.id, tool, input: inp, trusted })
    let patch: { data?: unknown; state?: WidgetEntry['body']['state']; note?: string }
    if (act.run) patch = await act.run(ctx, { ...w, body: { ...w.body, data } }, input, runTool)
    else if (act.tool) {
      await runTool(act.tool, act.toInput ? act.toInput(data, input) : input)
      patch = act.done ?? {}
    } else throw new Error('Action does nothing')
    ok = true
    return ctx.tx.update(id, { ...patch, ...(patch.note === undefined ? { note: undefined } : {}) })! as WidgetEntry
  } catch (err) {
    const note = errMsg(err).slice(0, 200)
    ctx.tx.update(id, { note })
    throw err instanceof HttpError ? err : new HttpError(500, note)
  } finally {
    busy.delete(id)
    ctx.audit.log('widget_action', w.agentId, { entryId: id, plugin: m.id, type: w.body.type, action, tool: act.tool, ok })
  }
}

export function widgetRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/widgets/:entryId/action', async (c) => {
    const b = body.parse(await c.req.json())
    return c.json({ entry: await runWidgetAction(ctx, c.req.param('entryId'), b.action, b.input) } satisfies WidgetActionResponse)
  })
}
