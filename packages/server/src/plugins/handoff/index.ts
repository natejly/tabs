import type { PlanItem, WidgetState } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Target, TurnState } from '../../tools/types.js'
import { redactSecrets } from '../../redact.js'
import { uid } from '../../util.js'
import type { PluginManifest, WidgetEntry } from '../types.js'
import { buildHandoff, failedOnly, lines, STATUS_CHIP, type HandoffData, type HandoffFile, type HandoffStatus } from './build.js'

const TYPE = 'handoff.summary'
const STATUSES: HandoffStatus[] = ['done', 'partial', 'needs', 'unverified']

const strs = (v: unknown, max = 20): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, max).map((x) => x.slice(0, 200)) : [])
const parse = (v: unknown): HandoffData => {
  const d = v as Partial<HandoffData> | null
  if (!d || typeof d !== 'object' || !STATUSES.includes(d.status as HandoffStatus)) throw new Error('Invalid handoff card')
  const files = (Array.isArray(d.files) ? d.files : []).slice(0, 50).map((f: HandoffFile) => {
    if (!f || typeof f.id !== 'string' || typeof f.name !== 'string' || typeof f.size !== 'number' || typeof f.kind !== 'string' || typeof f.version !== 'number') throw new Error('Invalid file')
    return { id: f.id.slice(0, 100), name: f.name.slice(0, 400), size: f.size, kind: f.kind.slice(0, 20), version: f.version }
  })
  return { status: d.status as HandoffStatus, files, done: strs(d.done), notDone: strs(d.notDone), needs: strs(d.needs), ...(typeof d.resume === 'string' && d.resume ? { resume: d.resume.slice(0, 120) } : {}), ...(d.resuming ? { resuming: true as const } : {}) }
}

const fallback = (d: HandoffData): string => [STATUS_CHIP[d.status], ...lines(d), ...(d.files.length ? [`Files: ${d.files.map((f) => f.name).join(', ')}`] : [])].join('\n').slice(0, 590)
/** Needs-you and partial cards stay live (a button or a note to act on); the rest are history. */
const stateOf = (d: HandoffData): WidgetState => (d.status === 'needs' || d.status === 'partial' ? 'active' : 'done')

/** This turn's entries, oldest first. */
const since = (ctx: Ctx, t: Target, at: number) => ctx.tx.page(t.tAgentId, undefined, 200, t.tSessionId).filter((e) => e.createdAt >= at).sort((a, b) => a.createdAt - b.createdAt)

const planOf = (ctx: Ctx, turn: TurnState): PlanItem[] => {
  const e = turn.planEntryId ? ctx.tx.get(turn.planEntryId) : undefined
  return e?.body.kind === 'plan' ? e.body.todos : []
}

/** A turn's deliverables: the files its `deliver` calls handed over. */
const delivered = (entries: ReturnType<typeof since>): HandoffFile[] => {
  const seen = new Map<string, HandoffFile>()
  for (const e of entries) if (e.body.kind === 'widget' && (e.body.type === 'files.delivered' || e.body.type === 'computer.delivered')) for (const f of ((e.body.data as { files?: HandoffFile[] }).files ?? [])) seen.set(f.id, f)
  return [...seen.values()]
}

const handoff: PluginManifest = {
  id: 'handoff',
  name: 'Handoff',
  icon: 'check',
  version: '1.0.0',
  description: 'Ends a working turn with what was done and what needs you',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  capabilities: ['inbox', 'loop:runTurn'],
  client: { desktop: 'handoff', ios: 'generic' },
  widgets: {
    [TYPE]: {
      parse,
      actions: {
        // Not an approval: the continuation goes through the normal gate, which asks again with the real card.
        resume: {
          ownerOnly: true,
          async run(ctx, w) {
            const d = w.body.data as HandoffData
            if (!d.resume) throw new Error('Nothing to resume')
            if (ctx.agents.get(w.agentId)?.currentSessionId !== w.sessionId) return { state: 'done', note: 'This conversation ended' }
            await ctx.loop.sendPrompt({ agentId: w.agentId, messageId: uid(), text: `Continue the task; the step that needed approval was: ${redactSecrets(d.resume).replace(/\s+/g, ' ').slice(0, 120)}`, replyTo: w.entryId, initiator: 'user', queue: true })
            ctx.inbox.retract(`handoff:${w.entryId}`)
            const { resume: _gone, ...rest } = d
            return { data: { ...rest, resuming: true }, note: 'Asked to continue. It will ask you to approve again' }
          },
        },
      },
    },
  },
  cards: {
    [TYPE]: {
      model: (data) => {
        const d = parse(data)
        return {
          title: STATUS_CHIP[d.status], lines: lines(d),
          rows: d.files.map((f) => ({ id: f.id, title: f.name })),
          actions: d.resume ? [{ label: 'Approve and resume', action: 'resume', primary: true }] : [],
        }
      },
    },
  },
  /** Open plan items mean the work is not finished, whatever the reply says. */
  outcomeHints: (ctx, _t, turn) => (planOf(ctx, turn).some((x) => x.status === 'pending' || x.status === 'in_progress') ? { partial: ['todos'] } : undefined),
  async turnEnd(ctx, t, turn, { startedAt, outcome, outcomeReasons }) {
    if (!outcome) return
    const entries = since(ctx, t, startedAt)
    const files = delivered(entries)
    // The chat's earlier card: an Approve-and-resume continuation updates it; any other new card closes what is still open.
    const cards = ctx.tx.page(t.tAgentId, undefined, 200, t.tSessionId).filter((e): e is WidgetEntry => e.body.kind === 'widget' && e.body.type === TYPE).sort((a, b) => a.createdAt - b.createdAt)
    const last = cards.at(-1)
    const prev = last && (last.body.data as HandoffData).resuming ? last : undefined
    if (!files.length && !prev && outcome !== 'partial' && outcome !== 'blocked') return // done and unverified turns only get a card for their files
    const failed = outcomeReasons?.filter((r) => r.startsWith('failed:')).flatMap((r) => {
      const name = r.slice(7)
      const call = [...entries].reverse().find((e) => e.body.kind === 'tool_call' && e.body.name === name && e.body.status === 'error')
      const out = call?.body.kind === 'tool_call' ? call.body.output : undefined
      return [{ name, input: call?.body.kind === 'tool_call' ? call.body.input : undefined, ...(out ? { reason: out.trim().split('\n')[0] } : {}) }]
    }) ?? []
    const asks = entries.flatMap((e) => (e.body.kind === 'approval' && (e.body.status === 'expired' || e.body.status === 'denied') ? [{ status: e.body.status as string, title: e.body.presentation?.title || e.body.title, by: e.body.decidedBy }] : []))
    const data = buildHandoff({ outcome, reasons: outcomeReasons ?? [], files, todos: planOf(ctx, turn), failed, asks })
    if (!files.length && !prev && failedOnly(data, failed.length)) return
    let entryId: string
    if (prev) {
      const old = prev.body.data as HandoffData
      const merged: HandoffData = { ...data, files: [...new Map([...old.files, ...data.files].map((f) => [f.id, f])).values()], done: [...new Set([...old.done, ...data.done])] }
      entryId = prev.entryId
      ctx.tx.update(entryId, { data: merged, fallback: fallback(merged), state: stateOf(merged), ...(merged.status === 'done' ? { note: 'Finished after you approved it' } : {}) } as never)
    } else {
      for (const c of cards) if (c.body.state === 'active') { ctx.tx.update(c.entryId, { state: 'done', note: 'Continued below' } as never); ctx.inbox.retract(`handoff:${c.entryId}`) }
      entryId = ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: 'handoff', type: TYPE, data, fallback: fallback(data), state: stateOf(data) }, t.author).entryId
    }
    // Only a run nobody is watching, and only when the owner has something to do or read.
    const id = `handoff:${entryId}`
    if (turn.source !== 'user' && (data.status === 'needs' || data.status === 'partial')) {
      ctx.inbox.publish({
        id, pluginId: 'handoff', agentId: t.agent.id, kind: data.status === 'needs' ? 'question' : 'result',
        title: `${t.agent.name} ${data.status === 'needs' ? 'needs you' : 'stopped partway'}`, summary: lines(data).filter((l) => !l.startsWith('Done:'))[0] ?? STATUS_CHIP[data.status],
        actionable: data.status === 'needs', href: `chat/${t.tAgentId}?entry=${entryId}`,
      })
    } else ctx.inbox.retract(id)
  },
}
export default handoff
