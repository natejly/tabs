import type { MeetingCardData } from '@boathouse/protocol'
import type { PluginManifest } from '../types.js'
import { delHints } from './hints.js'
import { startSweep, unindexMeeting } from './rag.js'
import { meetingRoutes, recoverStale } from './routes.js'
import { getTranscriber, transcriberHint } from './slots.js'
import { meetings, segments, segsOf } from './store.js'
import { meetingTools } from './tools.js'

const GUIDE = 'Meeting notes are files; use meeting_transcript only for exact quotes; meeting_search finds lines across meetings; follow-ups use gmail_draft/tasks and need the owner\'s approval in a tainted turn.'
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
  untrusted: ['meeting_transcript', 'meeting_search'],
  defaultEnabled: true,
  collections: ['meetings', 'meeting_segments', 'meeting_speakers', 'meeting_hints'],
  guide: GUIDE,
  widgets: { 'meetings.card': { parse: parseCard, actions: {} } },
  status: (ctx) => (getTranscriber(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: transcriberHint(ctx) }),
  migrate: (ctx) => { if (!ctx.plugins.isOff('meetings')) recoverStale(ctx) },
  start: startSweep,
  onAgentDelete: (ctx, agentId) => {
    for (const m of meetings(ctx).list(agentId)) { unindexMeeting(ctx, m.id); delHints(ctx, m.id); for (const s of segsOf(ctx, m.id)) segments(ctx).del(s.id) }
    meetings(ctx).delByAgent(agentId)
  },
  routes: meetingRoutes,
}
export default plugin
