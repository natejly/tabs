import type { MeetingHint, MeetingSegment } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg, uid } from '../../util.js'
import { getRetrieval } from '../../retrieval.js'
import { meetingPrefs } from './prefs.js'
import { env, type Rec } from './store.js'

export const hints = (ctx: Ctx) => ctx.store<MeetingHint>('meeting_hints')
const last = new Map<string, number>()
/** Forget a meeting's hint rate limit. */
export const clearHints = (meetingId: string): void => { last.delete(meetingId) }
/** Delete a meeting's stored hints. */
export const delHints = (ctx: Ctx, meetingId: string): void => { for (const h of hints(ctx).list()) if (h.meetingId === meetingId) hints(ctx).del(h.id) }

const START = /^(who|what|when|where|why|how|which|do we|did we|can we|could we|should we|what about|remind me|any update)\b/i
export const looksLikeQuestion = (text: string): boolean => text.includes('?') || START.test(text.trim())

/** After a segment is stored: if it sounds like a question, look it up in the owner's documents and keep a good hit. One per 20 s per meeting. Never throws. */
export async function maybeHint(ctx: Ctx, m: Rec, seg: MeetingSegment, prev?: MeetingSegment): Promise<void> {
  try {
    if (!meetingPrefs(ctx).liveAnswers || !looksLikeQuestion(seg.text)) return
    const now = env.now()
    if (now - (last.get(m.id) ?? -Infinity) < 20_000) return
    last.set(m.id, now) // claim the slot before the await so two questions in one chunk make one lookup
    const query = `${prev?.text ?? ''} ${seg.text}`.trim()
    const found = (await getRetrieval(ctx).search(query, { agentId: m.agentId, limit: 3 })).filter((h) => h.score >= 2)
    if (!found.length || !ctx.store<Rec>('meetings').get(m.id)) { last.delete(m.id); return } // nothing good, or the meeting was deleted meanwhile
    hints(ctx).put({ id: uid(), meetingId: m.id, segmentId: seg.id, t0: seg.t0, query, hits: found, createdAt: now })
  } catch (e) {
    console.error('[meetings] hint failed:', errMsg(e))
  }
}
