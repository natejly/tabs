import { autonomyOfStep, stepOfMode, type Autonomy } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

/** The level the owner picked when they started this session (New tab); undefined = follows the Bot and the global level. */
export const modeLevel = (rec: Rec): Autonomy | undefined => (rec.startMode ? autonomyOfStep(stepOfMode(rec.startMode)) : undefined)

/** A picked mode decides, Act included: the home Bot's Skip permissions must not waive cards for a session the owner configured (Act on its own still keeps the floors and the tainted-call cards). */
export const skipBlocked = (rec: Rec): boolean => !!rec.startMode

/** Skip permissions for this session: the owner's pick on a session that carries a mode (Skip permissions in its chip), else the home Bot's own switch. Either way the gate's floors (sends, payments, force pushes, saved secrets) still ask. */
export const skipOn = (ctx: Ctx, rec: Rec): boolean => (rec.startMode ? rec.startMode === 'skip' : !!ctx.agents.get(rec.agentId)?.skipPermissions)

/** What the owner said to an owner-started session (its first prompt, then each message they sent): the classifier's context, in place of the home Bot's chat, which is about something else. */
export function ownerWords(ctx: Ctx, rec: Rec, n = 3): string[] {
  // newest first with a limit: a long session keeps more than the first thousand events
  const rows = ctx.db.prepare("SELECT data FROM claude_code_events WHERE session_id=? AND json_extract(data,'$.kind')='note' AND json_extract(data,'$.from')='owner' ORDER BY seq DESC LIMIT ?").all(rec.id, n) as { data: string }[]
  const said = rows.map((r) => (JSON.parse(r.data) as { text: string }).text.replace(/^Owner( \(queued\))?: /, '')).reverse()
  return [...new Set([rec.prompt, ...said])].slice(-n)
}
