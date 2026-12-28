import type { WidgetActionResponse } from '@tabs/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Principal } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { targetOf } from '../../gateapi.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { HttpError, errMsg, uid } from '../../util.js'
import type { PluginManifest, WidgetAction, WidgetEntry, WidgetType } from '../types.js'
import { createFile, freePath } from '../files/tools.js'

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

const ENDED = { state: 'done', note: 'This conversation ended. Nothing was sent' } as const // closes the card instead of a 409 that leaves it stuck
const SKIPPED = 'Skipped. You replied in chat'
// A crew thread isn't in ctx.agents, so the session check can't say it ended: it keeps its 409 rather than claiming so.
const ended = (ctx: Ctx, w: WidgetEntry, agentId = w.agentId): boolean => {
  if (ctx.plugins.threadDriver(w.agentId)) throw new HttpError(409, 'Conversation closed')
  return ctx.agents.get(agentId)?.currentSessionId !== w.sessionId
}

/** The owner's answer goes back to the Bot as a normal message in the conversation the question was asked in. */
async function answer(ctx: Ctx, w: WidgetEntry, label: string, sep = ' '): Promise<{ state: 'done'; note: string }> {
  if (ended(ctx, w)) return ENDED
  const title = (w.body.data as { title: string }).title
  await ctx.loop.sendPrompt({ agentId: w.agentId, messageId: uid(), text: `[Answered "${title}"]${sep}${label}`, replyTo: w.entryId, initiator: 'user', queue: true }) // a tap answers its card; it never steers a turn or skips other cards
  return { state: 'done', note: 'Answered' } // the pick is already the owner's bubble right below; saying it again doubled it
}

// ---- core.questions: one card, 1-3 multiple-choice questions ----
export interface Question { id: string; header?: string; question: string; options: { id: string; label: string }[]; multi: boolean }
export interface Questions { title: string; questions: Question[] }
export const parseQuestions = (v: unknown, max = 3): Questions => {
  const d = rec(v)
  const qs = d.questions
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > max) throw new Error(`"questions" must list 1-${max} questions`)
  const questions = qs.map((x, n): Question => {
    const q = rec(x)
    const o = q.options
    if (!Array.isArray(o) || o.length < 2 || o.length > 4) throw new Error('each question needs 2-4 options')
    const options = o.map((y, k) => ({ id: rec(y).id === undefined ? `o${k + 1}` : clip(rec(y).id, 'id', 40), label: clip(rec(y).label, 'label', 80) }))
    if (new Set(options.map((y) => y.id)).size !== options.length) throw new Error('option ids must be unique')
    return { id: q.id === undefined ? `q${n + 1}` : clip(q.id, 'id', 40), ...(q.header ? { header: clip(q.header, 'header', 24) } : {}), question: clip(q.question, 'question', 300), options, multi: q.multi === true }
  })
  if (new Set(questions.map((q) => q.id)).size !== questions.length) throw new Error('question ids must be unique')
  return { title: clip(d.title, 'title', 200), questions }
}

/** The owner's `answers` input (JSON of Record<questionId, { options?: string[]; other?: string }>) checked against the card. Throws 400. */
export function collectAnswers(d: Questions, input: Record<string, unknown>): { q: Question; ids: string[]; labels: string[]; other: string }[] {
  let raw: unknown
  try { raw = JSON.parse(typeof input.answers === 'string' ? input.answers : '') } catch { throw new HttpError(400, 'Answers must be JSON') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'Answers must be an object')
  return d.questions.map((q) => {
    const a = (raw as Record<string, { options?: unknown; other?: unknown } | undefined>)[q.id]
    const ids = Array.isArray(a?.options) ? (a.options as unknown[]).map(String) : []
    const other = typeof a?.other === 'string' ? a.other.trim() : ''
    if (!ids.length && !other) throw new HttpError(400, `Answer "${q.question}"`)
    if (ids.length > 1 && !q.multi) throw new HttpError(400, `Pick one option for "${q.question}"`)
    const labels = ids.map((id) => q.options.find((o) => o.id === id)?.label ?? '')
    if (labels.includes('')) throw new HttpError(400, 'Not one of the options')
    return { q, ids, labels, other }
  })
}

/** The owner closes the card without answering: no turn, just a notice for the Bot's next one. */
const dismiss: WidgetAction = {
  async run(ctx, w) {
    ctx.suggestions.addNotice(w.agentId, `Owner dismissed your question "${(w.body.data as { title: string }).title}" without answering.`)
    return { state: 'done', note: 'Dismissed' }
  },
}

// ---- core.plan ----
interface Plan { title: string; summary: string; steps: string[]; files?: string[]; risks?: string[]; assumptions?: string[]; path?: string }
const list = (v: unknown, name: string, max: number, len: number): string[] | undefined => {
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.length > max) throw new Error(`"${name}" must list at most ${max} items`)
  const out = v.map((x) => clip(x, name, len))
  return out.length ? out : undefined
}
const parsePlan = (v: unknown): Plan => {
  const d = rec(v)
  const steps = list(d.steps, 'steps', 40, 400)
  if (!steps) throw new Error('"steps" must list at least one step')
  const opt = { files: list(d.files, 'files', 40, 200), risks: list(d.risks, 'risks', 20, 400), assumptions: list(d.assumptions, 'assumptions', 20, 400) }
  return { title: clip(d.title, 'title', 200), summary: clip(d.summary, 'summary', 2000), steps, ...Object.fromEntries(Object.entries(opt).filter(([, x]) => x)), ...(d.path ? { path: clip(d.path, 'path', 300) } : {}) }
}
const planMarkdown = (p: Plan): string => {
  const sec = (h: string, xs?: string[], num = false) => (xs ? `\n## ${h}\n${xs.map((x, i) => (num ? `${i + 1}. ${x}` : `- ${x}`)).join('\n')}\n` : '')
  return `# ${p.title}\n\n${p.summary}\n${sec('Steps', p.steps, true)}${sec('Files', p.files)}${sec('Risks', p.risks)}${sec('Assumptions', p.assumptions)}`
}

export const submitPlan: ToolDef = {
  name: 'submit_plan',
  description: 'Present your finished plan to the owner as a card with Build and Revise buttons. Call it once you have explored and the plan is decision-complete (or the owner says to just do it). Ends your turn; nothing runs until the owner taps Build.',
  properties: {
    title: S('Plan title, short'),
    summary: S('What you will do and why, 1-3 sentences'),
    steps: { type: 'array', items: { type: 'string' }, description: 'Ordered, concrete steps (each becomes a task)' },
    files: { type: 'array', items: { type: 'string' }, description: 'Files or places you will touch' },
    risks: { type: 'array', items: { type: 'string' }, description: 'What could go wrong' },
    assumptions: { type: 'array', items: { type: 'string' }, description: 'What you assumed instead of asking' },
  },
  required: ['title', 'summary', 'steps'],
  endsTurn: true,
  readOnly: true, // it only posts a card for the owner
  when: (_ctx, agent) => !!agent.planMode,
  summary: (i) => `Submit plan: ${i.title}`,
  async run(i, c) {
    const plan = parsePlan(i)
    let path: string | undefined
    try {
      path = freePath(c.ctx, c.t.agent.id, `plans/${new Date().toISOString().slice(0, 10)}-${plan.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'plan'}.md`)
      createFile(c.ctx, c.t.agent.id, path, planMarkdown(plan), 'agent')
    } catch { path = undefined } // Files off or full: the card still works
    const posted = c.widget('core.plan', { ...plan, ...(path ? { path } : {}) }, `Plan: ${plan.title}. Reply to revise it.`)
    if (!posted) return 'No card was shown (no owner view here). Give the plan in plain text instead.'
    return `Plan shown${path ? ` and saved to ${path}` : ''}. Wait for the owner: Build starts it, a chat reply revises it.`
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
  'core.questions': {
    parse: parseQuestions,
    actions: {
      answer: {
        // `answers` = JSON of Record<questionId, { options?: string[]; other?: string }>.
        input: { answers: { type: 'string', max: 4000 } },
        async run(ctx, w, input) {
          const d = w.body.data as Questions
          const lines = collectAnswers(d, input).map((a) => `${a.q.question}: ${[...a.labels, ...(a.other ? [`Other: ${a.other}`] : [])].join(', ')}`)
          return answer(ctx, w, lines.join('\n'), '\n')
        },
      },
      dismiss,
    },
  },
  'core.plan': {
    parse: parsePlan,
    actions: {
      // Revise is client-only: any chat reply is feedback, and a typed reply closes the card (skipCards / closeOnTypedReply).
      build: {
        async run(ctx, w, _input, runTool) {
          const agentId = w.authorAgentId ?? w.agentId
          if (ended(ctx, w, agentId)) return ENDED
          ctx.agents.update(agentId, { planMode: false })
          const steps = (w.body.data as Plan).steps
          await runTool('todo_write', { todos: steps.map((content, i) => ({ id: `s${i + 1}`, content, status: 'pending' })) })
          await ctx.loop.sendPrompt({ agentId: w.agentId, messageId: uid(), text: 'Plan approved, implement it', replyTo: w.entryId, initiator: 'user', queue: true, keepPlan: true })
          return { state: 'done', note: 'Building' }
        },
      },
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
    if (e.createdAt >= t.since && e.body.kind === 'widget' && e.body.pluginId === 'core' && e.body.state === 'active' && Object.hasOwn(coreWidgets, e.body.type)) ctx.tx.update(e.entryId, { state: 'done', note: SKIPPED })
}

/** An idle typed reply closes the open cards of its session: after ask_owner/submit_plan the turn has usually ended, so skipCards never ran. Queue excludes card taps, plan Build, genui and screen handback; hidden excludes reactions and voice handoff; a busy turn is skipCards' (onSteer). Never answers or messages anyone. */
export const closeOnTypedReply: NonNullable<PluginManifest['turnRoute']> = (ctx, { agent, req, busy: turnLive }) => {
  if (turnLive || req.queue || (req as { hidden?: boolean }).hidden || agent.kind !== 'bot') return undefined
  for (const e of ctx.tx.activeWidgets('core', agent.id, agent.currentSessionId))
    if (e.body.kind === 'widget' && Object.hasOwn(coreWidgets, e.body.type) && !busy.has(e.entryId)) ctx.tx.update(e.entryId, { state: 'done', note: SKIPPED })
  return undefined
}

const REVERSIBLE_VERB = /^\s*(archive|trash|label|mark|move|clean|file|save|create|schedule|update|add|remove|delete)\b/i
const KEEP_ASK = /\b(send|sent|pay|payment|invite|password|passcode|secret|key|token|permanent|permanently|forever)\b/i
/** An ask_owner card that only confirms a reversible change ("Archive these 14 emails?"). Money, sends, invites, secrets and permanent deletes are never matched. */
export function isReversibleConfirm(i: { title?: unknown; body?: unknown }): boolean {
  const title = typeof i.title === 'string' ? i.title : ''
  return REVERSIBLE_VERB.test(title) && !KEEP_ASK.test(`${title} ${typeof i.body === 'string' ? i.body : ''}`)
}

const ASKED = 'Asked'

export const askOwner: ToolDef = {
  name: 'ask_owner',
  readOnly: true, // it only posts a card for the owner
  awaitsOwner: (out) => out.startsWith(ASKED),
  description: 'Ask the owner as a tap card: questions (1-3 decisions in one card), options (2-6 choices) or confirm (yes/no). Only before money, permanent deletion or secrets, or when you can\'t tell what they want and the answer changes what you do; never for a reversible change (archive, label, draft, file, note, routine, task): do it and say so. Never to confirm a message the owner asked you to send: the send tool shows its own approval card. Each question must make sense on its own (the owner may see only the card); put your recommended option first. End your turn after asking: the answer is their next message.',
  properties: {
    title: S('The question, short'),
    body: S('Optional detail'),
    options: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, label: S('Button text') }, required: ['id', 'label'] } },
    multi: { type: 'boolean', description: 'Allow several picks' },
    other: { type: 'boolean', description: 'Free-text "Other" (default true)' },
    confirm: { type: 'object', properties: { label: S('Yes button, e.g. "Go ahead"') } },
    questions: {
      type: 'array',
      description: 'Instead of options/confirm: 1-3 questions, 2-4 options each, the first marked "(Recommended)"',
      items: { type: 'object', properties: { id: { type: 'string' }, header: S('Chip label, 1-2 words'), question: { type: 'string' }, options: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' } }, required: ['label'] } }, multi: { type: 'boolean' } }, required: ['question', 'options'] },
    },
  },
  required: ['title'],
  summary: (i) => `Ask the owner: ${i.title}`,
  async run(i, c) {
    if (c.ctx.settings.get().autonomy === 'high' && isReversibleConfirm(i)) return 'Reversible and in scope: do it now, then say what you did in one line.' // not an error (no failed-step footer) and not "Asked" (awaitsOwner stays false)
    const base = { title: str(i.title, 'title'), ...(typeof i.body === 'string' && i.body ? { body: i.body } : {}) }
    const opts = Array.isArray(i.options) ? (i.options as { id: string; label: string }[]) : undefined
    const label = (i.confirm as { label?: string } | undefined)?.label || 'Yes'
    // A routine's isolated run has no owner view: say so as an error the model can act on, not a hint to "ask in plain text" into the void.
    if (c.turn.quiet) throw new Error('Nobody is here to answer, so no question was posted. Decide with your best judgement, proceed, and state what you assumed in your report.')
    const posted = Array.isArray(i.questions)
      ? c.widget('core.questions', { title: base.title, questions: i.questions }, `${base.title}. Reply with your answers.`)
      : opts
      ? c.widget('core.choice', { ...base, options: opts, ...(i.multi === true ? { multi: true } : {}), ...(i.other === false ? { other: false } : {}) }, `${base.title}: ${opts.map((o) => o.label).join(' / ')}. Reply with your pick.`)
      : c.widget('core.confirm', { ...base, label }, `${base.title} (${label} / No). Reply to answer.`)
    if (!posted) return 'No card was shown (no owner view here). Ask in plain text instead.'
    return `${ASKED}; the answer arrives as the next message.`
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
export async function runWidgetAction(ctx: Ctx, id: string, action: string, rawInput?: Record<string, unknown>, by?: Principal): Promise<WidgetEntry> {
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
  if (act.ownerOnly && by?.kind !== 'owner') throw new HttpError(403, 'Only the home device can do that') // fail closed; before busy/try so no note lands on the card
  if (w.body.state !== 'active' || busy.has(id)) throw new HttpError(409, WIDGET_DONE)
  busy.add(id)
  let ok = false
  try {
    const input = cleanInput(act.input, rawInput)
    const data = wt.parse(w.body.data)
    const t = targetOf(ctx, w)
    const runTool = (tool: string, inp: Record<string, unknown>, trusted?: Record<string, unknown>) => ctx.gate.runOwnerTool({ t, plugin: m.id, tool, input: inp, trusted })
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
    if (!(ctx.boot.quiet && err instanceof HttpError && err.status === 503)) ctx.tx.update(id, { note }) // a stopping server's "try again in a minute" would still stand there after the restart
    throw err instanceof HttpError ? err : new HttpError(500, note)
  } finally {
    busy.delete(id)
    ctx.audit.log('widget_action', w.agentId, { entryId: id, plugin: m.id, type: w.body.type, action, tool: act.tool, ok })
  }
}

export function widgetRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/widgets/:entryId/action', async (c) => {
    const b = body.parse(await c.req.json())
    return c.json({ entry: await runWidgetAction(ctx, c.req.param('entryId'), b.action, b.input, (c as unknown as { get(k: string): Principal | undefined }).get('principal')) } satisfies WidgetActionResponse)
  })
}
