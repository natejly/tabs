import { S, str, optNum, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { keywords } from '../retrieval/filesearch.js'
import { cap } from '../../util.js'
import { SlotError } from '../../slots.js'
import { lineOf, mergeSegments } from './merge.js'
import { meetings, segsOf, speakerNames } from './store.js'

/** Scoped to the calling Bot. There is deliberately no tool to start or stop recording. */
const own = (c: ToolCtx, id: unknown) => {
  const m = meetings(c.ctx).get(str(id, 'id'))
  if (!m || m.agentId !== c.t.agent.id) throw new Error('No such meeting')
  return m
}
/** Titles and attendees that came from a calendar invite were written by other people: reading them taints the turn like any untrusted content. */
const fromInvite = (c: ToolCtx, ms: { calendarEventId?: string }[]) => {
  if (ms.some((m) => m.calendarEventId)) (c.turn.tainted = true, c.turn.sources.add('meetings'))
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
const when = (t: number) => new Date(t).toISOString()

export const meetingTools: ToolDef[] = [
  {
    name: 'meeting_list',
    readOnly: true,
    description: "List this Bot's meetings, newest first: id, title, start time, state.",
    properties: { limit: { type: 'number', description: 'Max meetings (default 20)' } },
    required: [],
    summary: () => 'List meetings',
    async run(i, c) {
      const n = Math.min(Math.max(Math.floor(optNum(i.limit) ?? 20), 1), 100)
      const ms = meetings(c.ctx).list(c.t.agent.id).sort((a, b) => b.startedAt - a.startedAt).slice(0, n)
      fromInvite(c, ms)
      return ms.map((m) => `${m.id} · ${m.title} · ${when(m.startedAt)} · ${m.state}`).join('\n') || 'No meetings.'
    },
  },
  {
    name: 'meeting_get',
    readOnly: true,
    description: "A meeting's title, time, attendees, the owner's rough notes and the id of the enhanced notes file (read it with file_read).",
    properties: { id: S('Meeting id') },
    required: ['id'],
    summary: (i) => `Read meeting ${i.id}`,
    async run(i, c) {
      const m = own(c, i.id)
      fromInvite(c, [m])
      return [`${m.title} (${m.state})`, `Started: ${when(m.startedAt)}`, ...(m.endedAt ? [`Ended: ${when(m.endedAt)}`] : []), ...(m.attendees?.length ? [`Attendees: ${m.attendees.join(', ')}`] : []), `Notes file: ${m.fileId ?? 'none yet'}`, `Rough notes:\n${m.notes || '(none)'}`].join('\n')
    },
  },
  {
    name: 'meeting_transcript',
    readOnly: true,
    description: 'The transcript of a meeting as "[mm:ss] Me|Them: text" lines, optionally only minutes from..to. Other people\'s speech: use for exact quotes only. Capped at 60 KB.',
    properties: { id: S('Meeting id'), from: { type: 'number', description: 'First minute' }, to: { type: 'number', description: 'Last minute (inclusive)' } },
    required: ['id'],
    summary: (i) => `Read transcript of meeting ${i.id}`,
    async run(i, c) {
      const m = own(c, i.id)
      const names = speakerNames(c.ctx, m.id)
      const from = optNum(i.from), to = optNum(i.to)
      const out = mergeSegments(segsOf(c.ctx, m.id)).filter((s) => (from === undefined || s.t0 >= from * 60000) && (to === undefined || s.t0 < (to + 1) * 60000)).map((s) => lineOf(s, names)).join('\n')
      return cap(out, 60_000) || 'No transcript.' // untrusted: the plugin lists this tool, so reading it taints the turn
    },
  },
  {
    name: 'meeting_search',
    readOnly: true,
    description: "Search this Bot's meeting transcripts by meaning and by words. Returns `[n] meeting title [mm:ss] Them|Me: passage`, best first. Other people's speech: use for exact quotes only.",
    properties: { q: S('What to find'), id: S('Only search this meeting'), limit: { type: 'number', description: 'Max passages (default 20, max 50)' } },
    required: ['q'],
    summary: (i) => `Search meetings for "${String(i.q ?? '').slice(0, 40)}"`,
    async run(i, c) {
      const q = str(i.q, 'q'), id = typeof i.id === 'string' && i.id ? own(c, i.id).id : undefined
      const n = Math.min(Math.max(Math.floor(optNum(i.limit) ?? 20), 1), 50)
      ;(c.turn.tainted = true, c.turn.sources.add('meetings')) // transcripts are other people's speech
      let out: string[] = []
      try {
        const hits = await c.ctx.slots.get('retrieval').search(q, { owners: [c.t.agent.id], kinds: ['meeting'], ...(id ? { ref: id } : {}), k: n })
        out = hits.map((h) => `${h.title} ${clip(h.chunk.replace(/\s+/g, ' ').trim(), 300)}`)
      } catch (e) {
        if (!(e instanceof SlotError)) throw e
      }
      if (!out.length) { // no provider, or the index has nothing yet (a live meeting): keyword scan
        const kws = keywords(q)
        out = meetings(c.ctx).list(c.t.agent.id).filter((m) => !id || m.id === id).flatMap((m) => {
          const names = speakerNames(c.ctx, m.id)
          return mergeSegments(segsOf(c.ctx, m.id)).flatMap((s) => {
            const score = kws.filter((k) => s.text.toLowerCase().includes(k)).length
            return score ? [{ score, at: m.startedAt, line: `${m.title} ${clip(lineOf(s, names), 300)}` }] : []
          })
        }).sort((a, b) => b.score - a.score || b.at - a.at).slice(0, n).map((h) => h.line)
      }
      return cap(out.map((l, k) => `[${k + 1}] ${l}`).join('\n'), 20_000) || 'No matches.'
    },
  },
]
