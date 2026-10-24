import { log } from '../../log.js';
import type { Meeting, MeetingCardData, MeetingSegment, MeetingSpeaker } from '@boathouse/protocol'
import { EventEmitter } from 'node:events'
import type { Ctx } from '../../ctx.js'

/** The stored record: a Meeting plus private bookkeeping that never leaves the server. */
export type Rec = Meeting & { cardId?: string; lastChunkAt?: number }
export const meetings = (ctx: Ctx) => ctx.store<Rec>('meetings')
export const segments = (ctx: Ctx) => ctx.store<MeetingSegment>('meeting_segments')
export const segsOf = (ctx: Ctx, meetingId: string): MeetingSegment[] => segments(ctx).list().filter((s) => s.meetingId === meetingId)
/** In-process: emits the meeting id whenever segments were stored for it (the overlay's SSE stream listens). */
export const segBus = new EventEmitter().setMaxListeners(50)
export const speakers = (ctx: Ctx) => ctx.store<MeetingSpeaker>('meeting_speakers')
/** speaker id -> name for the speakers heard in a meeting. */
export const speakerNames = (ctx: Ctx, meetingId: string): Record<string, string> => {
  const ids = new Set(segsOf(ctx, meetingId).flatMap((s) => s.speaker ?? []))
  return Object.fromEntries(speakers(ctx).list().filter((p) => ids.has(p.id)).map((p) => [p.id, p.name]))
}
export const pub = ({ cardId: _c, lastChunkAt: _l, ...m }: Rec): Meeting => m

/** Test seam: the clock and the wait for in-flight chunks. */
export const env = { now: () => Date.now(), endWaitMs: 600_000 }

const cardState = (m: Meeting): MeetingCardData['state'] => (m.state === 'recording' ? 'live' : m.state)
export const cardData = (m: Meeting): MeetingCardData => ({ meetingId: m.id, title: m.title, state: cardState(m), startedAt: m.startedAt, ...(m.endedAt ? { endedAt: m.endedAt } : {}), hasThem: m.tracks.them !== 'none', ...(m.fileId ? { fileId: m.fileId } : {}) })
const fallback = (m: Meeting): string => `Meeting "${m.title}": ${m.state === 'recording' ? 'live' : m.state === 'ended' ? `ended, ${Math.max(1, Math.round(((m.endedAt ?? m.startedAt) - m.startedAt) / 60000))} min` : m.state}`.slice(0, 600)

/** Post the card on start, update it in place afterwards. Never throws: a missing card must not break recording. */
export function syncCard(ctx: Ctx, m: Rec): void {
  try {
    const body = { data: cardData(m), fallback: fallback(m), state: m.state === 'ended' ? ('done' as const) : m.state === 'failed' ? ('failed' as const) : ('active' as const) }
    if (m.cardId && ctx.tx.update(m.cardId, body)) return
    const a = ctx.agents.get(m.agentId)
    if (!a) return
    const e = ctx.tx.add(a.id, a.currentSessionId, { kind: 'widget', pluginId: 'meetings', type: 'meetings.card', ...body })
    meetings(ctx).put({ ...m, cardId: e.entryId })
    m.cardId = e.entryId
  } catch (e) {
    log.error('meetings', '[meetings] card failed:', { extra: e instanceof Error ? e.message : e })
  }
}
