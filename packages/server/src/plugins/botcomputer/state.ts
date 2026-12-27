import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import { redactSecrets } from '../../redact.js'
import { DEFAULT_QUOTA_MB } from './home.js'
import type { Autonomy, RiskKind } from './policy.js'

/** Per-Bot Computer settings. Only the owner's routes write these; the Bot's tools only read them. */
export interface BotComputer {
  id: string; agentId: string
  autonomy: Autonomy
  /** Linked computer that hosts the Bot's computer: a machine id from the paired list (or the server's own); undefined = the default (an always-on one). */
  hostId?: string
  /** Minutes of command run time per day on its computer; 0 = off. */
  dailyMinutes: number
  quotaMb: number
  extraProtected: string[]
  /** Local repository paths outside its home that the owner let it clone (a watched fixture, a project folder). */
  cloneSources: string[]
  dailySummary: boolean
  lastDigestAt: number
  /** Why the Bot is paused (computer time, disk); cleared the next day or by the owner. */
  paused?: { reason: 'minutes' | 'disk'; day: string; at: number }
  updatedAt: number
}
export const computersOf = (ctx: Ctx) => ctx.store<BotComputer>('botcomputer')
export const DEFAULTS = (agentId: string): BotComputer => ({ id: agentId, agentId, autonomy: 'report', dailyMinutes: 120, quotaMb: DEFAULT_QUOTA_MB, extraProtected: [], cloneSources: [], dailySummary: false, lastDigestAt: 0, updatedAt: 0 })
export const settingsOf = (ctx: Ctx, agentId: string): BotComputer => ({ ...DEFAULTS(agentId), ...(computersOf(ctx).get(agentId) ?? {}) })
export const saveSettings = (ctx: Ctx, s: BotComputer): BotComputer => computersOf(ctx).put({ ...s, updatedAt: Date.now() })
/** A duplicated Bot gets the owner's limits, host and daily summary. Its autonomy and the outside folders it may clone were allowed to the first Bot only. */
export function copySettings(ctx: Ctx, from: string, to: string): void {
  if (!computersOf(ctx).get(from)) return // the defaults
  const { hostId, dailyMinutes, quotaMb, extraProtected, dailySummary } = settingsOf(ctx, from)
  saveSettings(ctx, { ...DEFAULTS(to), ...(hostId ? { hostId } : {}), dailyMinutes, quotaMb, extraProtected, dailySummary })
}
/** Boot: the daily dollar limit was removed. Drop it from old records, and let a Bot it had paused go on. */
export function dropDollarLimit(ctx: Ctx): void {
  for (const { dailyUsd, paused, ...s } of computersOf(ctx).list() as (BotComputer & { dailyUsd?: number })[]) {
    const byMoney = (paused?.reason as string | undefined) === 'usd'
    if (dailyUsd === undefined && !byMoney) continue
    computersOf(ctx).put({ ...s, ...(paused && !byMoney ? { paused } : {}) })
    if (byMoney) ctx.usage.unpause(s.agentId)
  }
}

/** An action parked for the owner. It runs only when they approve, however long that takes. */
export interface QueuedAction {
  id: string; agentId: string; kind: 'shell' | 'pr_open'
  command: string; cwd: string; risk: RiskKind; why: string; title: string
  /** The run read untrusted content (a watch event) before asking. */
  tainted: boolean
  createdAt: number; status: 'pending' | 'approved' | 'denied' | 'done' | 'failed'; decidedAt?: number; result?: string
}
export const actionsOf = (ctx: Ctx) => ctx.store<QueuedAction>('botactions')

/** `budget`: paused for the day (computer time or disk). */
export type LogKind = 'run' | 'queued' | 'approved' | 'denied' | 'watch' | 'wake' | 'note' | 'blocked' | 'budget' | 'pr' | 'commit' | 'digest' | 'stop' | 'wipe' | 'settings'
export interface LogRow { id: string; agentId: string; at: number; kind: LogKind; text: string; /** Worth a line in the digest. */ notable: boolean }
export const logOf = (ctx: Ctx) => ctx.store<LogRow>('botlog')
export const LOG_KEEP = 500

/** The running activity log. Text is redacted and cut; the table is capped per Bot. Also audited. */
export function logActivity(ctx: Ctx, agentId: string, kind: LogKind, text: string, notable = false): LogRow {
  const row: LogRow = { id: uid(), agentId, at: Date.now(), kind, text: redactSecrets(text).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').slice(0, 400), notable }
  const coll = logOf(ctx)
  coll.put(row)
  ctx.audit.log(`botcomputer_${kind}`, agentId, { text: row.text.slice(0, 200) })
  const all = coll.list(agentId)
  if (all.length > LOG_KEEP) for (const r of all.slice(0, all.length - LOG_KEEP)) coll.del(r.id)
  return row
}
