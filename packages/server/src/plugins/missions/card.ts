import type { Mission, MissionNeed, MissionStep } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { WidgetAction, WidgetType } from '../types.js'
import { crewOf } from './store.js'

export interface NeedCard { missionId: string; kind: MissionNeed['kind']; stepId?: string; title: string; text: string; actions: { id: string; label: string; confirm?: boolean; note?: boolean }[] }

const ACTIONS: Record<MissionNeed['kind'], NeedCard['actions']> = {
  plan: [{ id: 'start', label: 'Start mission' }, { id: 'discard', label: 'Discard', confirm: true }],
  review: [{ id: 'approve', label: 'Approve and continue' }, { id: 'changes', label: 'Ask for changes', note: true }],
  replan: [{ id: 'replan_approve', label: 'Approve new plan' }, { id: 'replan_reject', label: 'Keep the old plan' }],
  budget: [{ id: 'raise', label: 'Raise cap' }, { id: 'stop', label: 'Stop', confirm: true }],
  failed: [{ id: 'resume', label: 'Try again' }, { id: 'stop', label: 'Stop', confirm: true }],
  interrupted: [{ id: 'resume', label: 'Run it again' }, { id: 'stop', label: 'Stop', confirm: true }],
  done_check: [{ id: 'done', label: 'Mark done' }, { id: 'not_yet', label: 'Not yet' }],
}

/** One card in the crew thread for a Needs you; returns its entry id ('' when the crew is gone). */
export function postCard(ctx: Ctx, m: Mission, need: MissionNeed): string {
  const crew = crewOf(ctx, m)
  if (!crew) return ''
  const data: NeedCard = { missionId: m.id, kind: need.kind, ...(need.stepId ? { stepId: need.stepId } : {}), title: m.title, text: need.text, actions: ACTIONS[need.kind] }
  return ctx.tx.add(crew.id, crew.threadSessionId, { kind: 'widget', pluginId: 'missions', type: 'missions.need', data, fallback: `Mission "${m.title}" needs you: ${need.text} Open the crew's Mission tab.`.slice(0, 600), state: 'active' }, m.leadId).entryId
}

/** The need was handled (on the card or in the tab): the card stops asking. */
export function closeCard(ctx: Ctx, need: MissionNeed | undefined, note: string): void {
  const e = need?.cardEntryId ? ctx.tx.get(need.cardEntryId) : undefined
  if (e?.body.kind === 'widget' && e.body.state === 'active') ctx.tx.update(e.entryId, { state: 'done', note })
}

type Act = (ctx: Ctx, missionId: string, cardId: string, input: Record<string, unknown>) => Promise<string>
/** The card's buttons run the same functions as the routes (runner.ts); `act` is set by index.ts to avoid an import cycle. */
export const handlers: { act?: Act } = {}

const names = ['start', 'discard', 'approve', 'changes', 'replan_approve', 'replan_reject', 'raise', 'resume', 'stop', 'done', 'not_yet'] as const
const bound = (name: (typeof names)[number]): WidgetAction => ({
  ...(name === 'changes' ? { input: { note: { type: 'string' as const, max: 1000 } } } : {}),
  ownerOnly: true,
  ...(name === 'discard' || name === 'stop' ? { confirm: true } : {}),
  async run(ctx, w, input) {
    if (!handlers.act) throw new HttpError(409, 'Missions are not ready')
    const note = await handlers.act(ctx, (w.body.data as NeedCard).missionId, w.entryId, { ...input, action: name })
    return { state: 'done', note }
  },
})
export const needCard: WidgetType = {
  parse(v) {
    const d = v as NeedCard
    if (!d || typeof d.missionId !== 'string' || typeof d.text !== 'string' || !Array.isArray(d.actions)) throw new Error('bad mission card')
    return d
  },
  actions: Object.fromEntries(names.map((n) => [n, bound(n)])),
}

// ---- a step's multiple-choice question (P71) ----
export interface AskCard { missionId: string; stepId: string; title: string; text: string; options: string[]; details?: Record<string, string>; reasonFor?: string[]; kind?: string; expiresAt: number }
export function postAsk(ctx: Ctx, m: Mission, s: MissionStep): string {
  const crew = crewOf(ctx, m), q = s.question
  if (!crew || !q) return ''
  const data: AskCard = { missionId: m.id, stepId: s.id, title: m.title, text: q.text, options: q.options, ...(q.details ? { details: q.details } : {}), ...(q.reasonFor ? { reasonFor: q.reasonFor } : {}), ...(q.kind ? { kind: q.kind } : {}), expiresAt: q.expiresAt }
  return ctx.tx.add(crew.id, crew.threadSessionId, { kind: 'widget', pluginId: 'missions', type: 'missions.ask', data, fallback: `Mission "${m.title}" asks: ${q.text} (${q.options.join(' / ')})`.slice(0, 600), state: 'active' }, s.assigneeId).entryId
}
export const askHandlers: { answer?: (ctx: Ctx, d: AskCard, choice: string | null, reason?: string) => string } = {}
const askAction = (withdraw: boolean): WidgetAction => ({
  ...(withdraw ? {} : { input: { choice: { type: 'string' as const, max: 200 }, reason: { type: 'string' as const, max: 500 } } }),
  ownerOnly: true,
  async run(ctx, w, input) {
    if (!askHandlers.answer) throw new HttpError(409, 'Missions are not ready')
    return { state: 'done', note: askHandlers.answer(ctx, w.body.data as AskCard, withdraw ? null : String(input.choice ?? ''), typeof input.reason === 'string' ? input.reason : undefined) }
  },
})
export const askCard: WidgetType = {
  parse(v) {
    const d = v as AskCard
    if (!d || typeof d.missionId !== 'string' || typeof d.stepId !== 'string' || !Array.isArray(d.options)) throw new Error('bad mission question card')
    return d
  },
  actions: { answer: askAction(false), withdraw: askAction(true) },
}
