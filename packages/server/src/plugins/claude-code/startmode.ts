import { autonomyOfStep, chatStep, stepOfMode, type Autonomy, type CodeMode } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { sessions, type Rec } from './store.js'

/** The level the owner picked when they started this session (New tab); undefined = follows the Bot and the global level. */
export const modeLevel = (rec: Rec): Autonomy | undefined => (rec.startMode ? autonomyOfStep(stepOfMode(rec.startMode)) : undefined)

/** The owning Bot's live Skip switch, as this session sees it: a stricter mode the owner picked in the session's Permissions menu wins over it. */
export const botSkips = (ctx: Ctx, rec: Rec): boolean => !unskippable(ctx, rec) && !rec.ownerMode && !!ctx.agents.get(rec.agentId)?.skipPermissions
/** Skip permissions for this session: the session's own Skip pick or the owning Bot's live switch, whatever mode the session started at. Skip approves everything except sends as you, payments and saved secrets, which still ask. */
export const skipOn = (ctx: Ctx, rec: Rec): boolean => !unskippable(ctx, rec) && (rec.startMode === 'skip' || botSkips(ctx, rec))
/** A workflow step, or a helper it started. */
export const unskippable = (ctx: Ctx, rec: Rec): boolean => !!rec.noSkip || (!!rec.delegatedBy && !!sessions(ctx).get(rec.delegatedBy)?.noSkip)

/** The mode this session works in right now, as one a start can name: its own pick, else its Bot's level. What a helper on a linked server is started in, which knows neither. */
export function modeNow(ctx: Ctx, rec: Rec): CodeMode {
  if (skipOn(ctx, rec)) return 'skip'
  if (rec.startMode) return rec.startMode === 'skip' ? 'act' : rec.startMode
  const bot = ctx.agents.get(rec.agentId), s = ctx.settings.get()
  return !bot || (!bot.autonomy && s.autonomyOverride) ? 'ask' : chatStep({ ...bot, skipPermissions: false }, s.autonomy) // custom approval settings are no one mode: the strictest
}

/** What the owner said to an owner-started session (its first prompt, then each message they sent): the classifier's context, in place of the home Bot's chat, which is about something else. */
export function ownerWords(ctx: Ctx, rec: Rec, n = 3): string[] {
  // newest first with a limit: a long session keeps more than the first thousand events
  const rows = ctx.db.prepare("SELECT data FROM claude_code_events WHERE session_id=? AND json_extract(data,'$.kind')='note' AND json_extract(data,'$.from')='owner' ORDER BY seq DESC LIMIT ?").all(rec.id, n) as { data: string }[]
  const said = rows.map((r) => (JSON.parse(r.data) as { text: string }).text.replace(/^Owner( \(queued\))?: /, '')).reverse()
  return [...new Set([rec.prompt, ...said])].slice(-n)
}
