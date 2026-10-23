import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { localDate } from '../../heartbeat.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import type { PluginManifest } from '../types.js'

const MAX_OPEN = 30
const STALE_MS = 7 * 86_400_000
const GUIDE = `Open loops: when the owner agrees to do something later, or you owe them a follow-up, call loop_add {text, due?} in this chat. due is YYYY-MM-DD when they named a day. Call loop_done {id} when it is finished (loop_list shows ids). Do not add a loop for work you finish in this same turn.`

interface Loop { id: string; agentId: string; text: string; due: string | null; createdAt: number }

const loops = (ctx: Ctx) => ctx.store<Loop>('loops')
const open = (ctx: Ctx, agentId: string) => loops(ctx).list(agentId).filter((l) => l.agentId === agentId)
const line = (s: string) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
const ownerChat = (c: ToolCtx) => c.source === 'user' && !c.isChild
const REFUSAL = 'Open loops can only be changed in a chat with the owner.'

function dueOf(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null
  const t = str(v, 'due').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  const dt = m && new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))
  if (!m || !dt || dt.getUTCFullYear() !== +m[1]! || dt.getUTCMonth() !== +m[2]! - 1 || dt.getUTCDate() !== +m[3]!)
    throw new Error('due must be a real date, YYYY-MM-DD')
  return t
}

const plusDays = (day: string, n: number) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + n)).toISOString().slice(0, 10)

/** Loops the heartbeat and the morning brief should see: overdue, due within 7 days, undated, or stale. Later ones stay on loop_list. */
export function loopsSituation(ctx: Ctx, agent: Agent, now = new Date()): string | undefined {
  const today = localDate(now, ctx.settings.timezone())
  const horizon = plusDays(today, 7)
  const lines = open(ctx, agent.id).flatMap((l) => {
    if (l.due && l.due > horizon) return []
    const age = now.getTime() - l.createdAt
    const mark = l.due && l.due < today ? `overdue, was due ${l.due}`
      : l.due === today ? 'due today'
      : l.due ? `due ${l.due}`
      : age >= STALE_MS ? `stale, open ${Math.floor(age / 86_400_000)} days`
      : 'open'
    return [`- ${l.text} (${mark})`]
  })
  return lines.length ? `Open loops:\n${lines.join('\n')}` : undefined
}

const tools: ToolDef[] = [
  {
    name: 'loop_add',
    description: 'Remember one follow-up owed to the owner. One line. due is YYYY-MM-DD when they named a day.',
    properties: { text: S('What to follow up on, one line'), due: S('YYYY-MM-DD, if they named a day') },
    required: ['text'],
    parentOnly: true,
    summary: (i) => `Loop: ${i.text}`,
    async run(i, c) {
      if (!ownerChat(c)) return REFUSAL
      const text = line(str(i.text, 'text'))
      if (!text) throw new Error('text is empty')
      const due = dueOf(i.due)
      const rows = open(c.ctx, c.t.agent.id)
      if (rows.length >= MAX_OPEN) return `You already have ${MAX_OPEN} open loops. Close one with loop_done before adding another.`
      if (rows.some((l) => l.text.toLowerCase() === text.toLowerCase() && l.due === due)) return 'That loop is already open.'
      const row: Loop = { id: uid(), agentId: c.t.agent.id, text, due, createdAt: Date.now() }
      loops(c.ctx).put(row)
      return `Open loop ${row.id}${due ? ` due ${due}` : ''}.`
    },
  },
  {
    name: 'loop_done',
    description: 'Close an open loop by id once it is finished.',
    properties: { id: S('Loop id from loop_list') },
    required: ['id'],
    parentOnly: true,
    summary: (i) => `Close loop ${i.id}`,
    async run(i, c) {
      if (!ownerChat(c)) return REFUSAL
      const id = str(i.id, 'id')
      const row = loops(c.ctx).get(id)
      if (!row || row.agentId !== c.t.agent.id) throw new Error('No such open loop. loop_list shows the ids.')
      loops(c.ctx).del(id)
      return `Closed: ${row.text}`
    },
  },
  {
    name: 'loop_list',
    description: 'List this Bot\'s open loops, oldest first, with ids.',
    properties: {},
    required: [],
    parentOnly: true,
    summary: () => 'List open loops',
    async run(_i, c) {
      const rows = open(c.ctx, c.t.agent.id)
      return rows.length ? rows.map((l) => `${l.id} ${l.text}${l.due ? ` due ${l.due}` : ''}`).join('\n') : 'No open loops.'
    },
  },
]

const plugin: PluginManifest = {
  id: 'loops',
  name: 'Open loops',
  icon: 'check',
  version: '1.0.0',
  description: 'Follow-ups the Bot promised, read by the morning brief',
  tools,
  hot: ['loop_add', 'loop_done', 'loop_list'],
  outbound: [],
  defaultEnabled: true,
  childExcluded: true,
  collections: ['loops'],
  guide: GUIDE,
  situation: (ctx, agent) => loopsSituation(ctx, agent),
  migrate(ctx) {
    if (kvGet(ctx.db, 'loops.given')) return
    for (const a of ctx.agents.list()) {
      if (a.kind !== 'bot' || !a.plugins || a.plugins.includes('loops')) continue
      ctx.agents.update(a.id, { plugins: [...a.plugins, 'loops'] })
    }
    kvSet(ctx.db, 'loops.given', '1')
  },
  onAgentDelete: (ctx, id) => loops(ctx).delByAgent(id),
}

export default plugin
