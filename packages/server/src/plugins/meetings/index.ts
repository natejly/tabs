import type { MeetingCardData } from '@grokbot/protocol'
import { errMsg } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { finish, meetingRoutes, NO_KEY } from './routes.js'
import { getTranscriber } from './slots.js'
import { env, meetings, segments, segsOf, syncCard } from './store.js'
import { meetingTools } from './tools.js'

const GUIDE = 'Meeting notes are files; use meeting_transcript only for exact quotes; follow-ups use gmail_draft/tasks and need the owner\'s approval in a tainted turn.'
const STALE_MS = 180_000
const STATES = ['live', 'processing', 'ended', 'failed']

/** Throws on bad data; the card's buttons are client-side, so there are no server actions. */
const parseCard = (v: unknown): MeetingCardData => {
  const d = v as Partial<MeetingCardData>
  if (!d || typeof d !== 'object' || typeof d.meetingId !== 'string' || typeof d.title !== 'string' || !STATES.includes(d.state as string) || typeof d.startedAt !== 'number' || typeof d.hasThem !== 'boolean') throw new Error('Invalid meeting card')
  if ((d.endedAt !== undefined && typeof d.endedAt !== 'number') || (d.fileId !== undefined && typeof d.fileId !== 'string')) throw new Error('Invalid meeting card')
  return { meetingId: d.meetingId, title: d.title.slice(0, 200), state: d.state!, startedAt: d.startedAt, hasThem: d.hasThem, ...(d.endedAt !== undefined ? { endedAt: d.endedAt } : {}), ...(d.fileId ? { fileId: d.fileId } : {}) }
}

const plugin: PluginManifest = {
  id: 'meetings',
  name: 'Meetings',
  icon: 'mic',
  version: '1.0.0',
  description: 'Record meetings, take rough notes, get enhanced notes',
  tools: meetingTools,
  hot: ['meeting_get'],
  outbound: [],
  untrusted: ['meeting_transcript'],
  suggestable: false,
  defaultEnabled: true,
  collections: ['meetings', 'meeting_segments'],
  guide: GUIDE,
  widgets: { 'meetings.card': { parse: parseCard, actions: {} } },
  status: (ctx) => (getTranscriber(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: NO_KEY }),
  // A meeting still recording with no chunk for 3 minutes (the app died) is finalized with what exists.
  migrate: (ctx) => {
    for (const m of meetings(ctx).list()) {
      if (m.state !== 'recording' || env.now() - (m.lastChunkAt ?? m.startedAt) < STALE_MS) continue
      const next = { ...m, state: 'processing' as const, endedAt: m.lastChunkAt ?? env.now() }
      meetings(ctx).put(next)
      syncCard(ctx, next)
      void finish(ctx, m.id, false).catch((e) => console.error('[meetings] recovery failed:', errMsg(e)))
    }
  },
  onAgentDelete: (ctx, agentId) => {
    for (const m of meetings(ctx).list(agentId)) for (const s of segsOf(ctx, m.id)) segments(ctx).del(s.id)
    meetings(ctx).delByAgent(agentId)
  },
  routes: meetingRoutes,
}
export default plugin
