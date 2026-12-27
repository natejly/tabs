import { afterFresh } from '../../transcript.js'
import type { AmbitionPlanData } from '@boathouse/protocol'
import { looksVerified } from '../../gateapi.js'
import { lastFileWrite } from '../../outcome.js'
import { S, type ToolCtx, type ToolDef, type TurnState } from '../../tools/types.js'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { noteFor, sizeOf } from './size.js'

const GUIDE = 'Depth: start from raw data (logs, db, real files) before summaries; use the experts\' instruments; set a hard target and state it; test assumptions against data. Never grade your own work: use a test, a tool or a verifier worker, then close ambition_plan with a verdict.'
const JUDGES = ['tests', 'tool', 'verifier', 'owner'] as const
const VERDICTS = ['pass', 'fail', 'unverified'] as const
const FIELDS = ['altitude', 'depth', 'range', 'verify'] as const
const WORKERS = ['task', 'run_in_background']

/** This turn's plan card: its entry, data and when the turn began. */
interface Card { entryId: string; data: AmbitionPlanData; since: number }
const cards = new WeakMap<TurnState, Card>()

const line = (d: AmbitionPlanData): string => {
  const word = d.verdict === 'pass' ? 'Verified' : d.verdict === 'fail' ? 'Failed' : d.verdict ? 'Not verified' : ''
  const why = d.verdict === 'pass' ? d.evidence : d.reason || d.evidence
  const parts = [d.altitude && `Goal: ${d.altitude}`, d.verify && `Check: ${d.verify}`, word && `${word}${why ? `: ${why}` : ''}`].filter(Boolean)
  return (parts.join(' · ') || 'Plan').slice(0, 590)
}
const cardState = (d: AmbitionPlanData) => (d.verdict === 'fail' ? ('failed' as const) : d.verdict ? ('done' as const) : ('active' as const))

/** Tool calls of this turn (finished ones), newest page of the chat. */
function calls(ctx: Ctx, agentId: string, sessionId: string, since: number) {
  return afterFresh(ctx.tx.page(agentId, undefined, 200, sessionId)).flatMap((e) => (e.createdAt >= since && e.body.kind === 'tool_call' && e.body.name !== 'ambition_plan' ? [e.body] : []))
}

/** Did the turn run a real check that backs a verdict from `judge`? */
function checked(ctx: Ctx, c: ToolCtx, since: number, judge?: string): boolean {
  const cs = calls(ctx, c.t.tAgentId, c.t.tSessionId, since)
  const prior = cs.map((b) => ({ name: b.name, input: (b.input ?? {}) as Record<string, unknown>, output: b.output ?? '', isError: b.status === 'error' }))
  // An unrelated finished tool call proves nothing: 'tests' and 'tool' both pass only on a read-back or real check.
  const lastWrite = lastFileWrite(prior) // a check before the last file write checked something else
  if (prior.some((b, n) => n > lastWrite && looksVerified(b.name, b.input, b.output, b.isError, prior.slice(0, n)))) return true
  if (judge === 'verifier') return cs.some((b) => WORKERS.includes(b.name) && b.status === 'done')
  return false
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 300) : '')

const planTool: ToolDef = {
  name: 'ambition_plan',
  description: 'Plan card. Call once with altitude, depth, range, verify beside your first tool calls; again at the end with verdict, evidence, judge. A pass shows unverified unless the turn ran a test, a clean build or lint, a verifier worker, or read back what it wrote or created; an unrelated tool call is not a check.',
  properties: {
    altitude: S('The goal behind the goal'), depth: S('Expert method or raw data you will use'), range: S('Another field\'s method that applies'), verify: S('What will prove it right'),
    verdict: { type: 'string', enum: ['pass', 'fail'], description: 'Set when the work is finished' }, evidence: S('What showed it'),
    judge: { type: 'string', enum: [...JUDGES], description: 'Who or what checked it' },
  },
  required: [],
  summary: () => 'Plan the task',
  async run(i, c) {
    const prev = cards.get(c.turn)
    const since = prev?.since ?? ctxSince(c)
    const d: AmbitionPlanData = { altitude: '', depth: '', range: '', verify: '', ...prev?.data }
    for (const f of FIELDS) if (text(i[f])) d[f] = text(i[f])
    if (text(i.evidence)) d.evidence = text(i.evidence)
    if (JUDGES.includes(i.judge as never)) d.judge = i.judge as AmbitionPlanData['judge']
    let note = ''
    if (i.verdict === 'pass' || i.verdict === 'fail') {
      d.verdict = i.verdict
      delete d.reason
      if (i.verdict === 'pass' && !checked(c.ctx, c, since, d.judge)) { d.verdict = 'unverified'; if (d.judge !== 'owner') delete d.judge; d.reason = 'No test, tool run or verifier worker ran for this task.'; note = ' No real check ran this turn, so it shows as unverified. Run a test or tool, or a verifier worker, then close again.' }
    }
    const fallback = line(d)
    if (prev && c.ctx.tx.update(prev.entryId, { data: d, fallback, state: cardState(d) } as never)) cards.set(c.turn, { ...prev, data: d })
    else {
      const entryId = c.widget('ambition.plan', d, fallback)
      if (entryId) cards.set(c.turn, { entryId, data: d, since })
    }
    return d.verdict ? `Plan card: ${d.verdict}.${note}` : 'Plan card posted. Go.'
  },
}

/** Start of the task this answers: the owner message of the turn, else the newest one in the chat, else the turn start. */
const ctxSince = (c: ToolCtx): number =>
  (c.turn.messageId ? c.ctx.tx.get(c.turn.messageId)?.createdAt : undefined) ??
  afterFresh(c.ctx.tx.page(c.t.tAgentId, undefined, 200, c.t.tSessionId)).reduce<number | undefined>((m, e) => (e.body.kind === 'user_message' && e.createdAt > (m ?? 0) ? e.createdAt : m), undefined) ??
  c.turn.startedAt ?? Date.now()

const parsePlan = (v: unknown): AmbitionPlanData => {
  const d = v as Partial<AmbitionPlanData>
  if (!d || typeof d !== 'object' || FIELDS.some((f) => typeof d[f] !== 'string')) throw new Error('Invalid plan card')
  if ((d.verdict !== undefined && !VERDICTS.includes(d.verdict)) || (d.judge !== undefined && !JUDGES.includes(d.judge)) || (d.evidence !== undefined && typeof d.evidence !== 'string') || (d.reason !== undefined && typeof d.reason !== 'string')) throw new Error('Invalid plan card')
  return { altitude: d.altitude!.slice(0, 300), depth: d.depth!.slice(0, 300), range: d.range!.slice(0, 300), verify: d.verify!.slice(0, 300), ...(d.verdict ? { verdict: d.verdict } : {}), ...(d.evidence ? { evidence: d.evidence.slice(0, 300) } : {}), ...(d.judge ? { judge: d.judge } : {}), ...(d.reason ? { reason: d.reason.slice(0, 300) } : {}) }
}

const ambition: PluginManifest = {
  id: 'ambition',
  name: 'Ambition',
  icon: 'target',
  version: '1.0.0',
  description: 'Plan, aim high and check the work on real tasks',
  tools: [planTool],
  hot: ['ambition_plan'],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  childExcluded: true,
  guide: GUIDE,
  widgets: { 'ambition.plan': { parse: parsePlan, actions: {} } },
  notes: async (_ctx, agent, m) => {
    const text = noteFor(agent.ambition ?? 'high', sizeOf(m.text))
    return text ? { text } : undefined
  },
  /** A passed check backs the turn's writes; a failed one means it is not finished. */
  outcomeHints: (_ctx, _t, turn) => {
    const v = cards.get(turn)?.data.verdict
    return v === 'pass' ? { verified: true } : v === 'fail' ? { partial: ['check_failed'] } : undefined
  },
  /** A planned turn that ended with no verdict but ran tools: say so on the card. Never claims success. */
  turnEnd: async (ctx, t, turn) => {
    const card = cards.get(turn)
    if (!card || card.data.verdict) return
    if (!calls(ctx, t.tAgentId, t.tSessionId, card.since).length) return
    const data: AmbitionPlanData = { ...card.data, verdict: 'unverified', reason: 'Finished without a check.' }
    if (data.judge !== 'owner') delete data.judge // no check ran, so nothing was "checked by" anything
    ctx.tx.update(card.entryId, { data, fallback: line(data), state: 'done' } as never)
    cards.set(turn, { ...card, data })
  },
}
export default ambition
