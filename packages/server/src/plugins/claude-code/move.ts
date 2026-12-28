import type { CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { linkMachine } from './autolink.js'
import { isServerMachine, machineLabel } from './machines.js'
import { ownedHere, peerForMachine, relayJson, type PeerRow } from './peers.js'
import { addRepo } from './repos.js'
import { create, dropJobFiles, stopConfirmed } from './runner.js'
import { dropAll } from './attach.js'
import { events, forgetDeleted, sessions, type Rec } from './store.js'
import { keepStarting } from './unsent.js'

/**
 * Moving a session to the server on the computer it runs on. Ownership rule: a session is owned by the server on the computer it RUNS on. A session this server drives on another
 * computer (through that computer's daemon) is handed to that computer's own server, so it keeps going when this one closes.
 *
 * Exactly one `claude --resume <id>` exists at every moment:
 *   1. this server stops its process and waits for the daemon's exit (no confirmation, no move);
 *   2. the other server takes in the record and the transcript as an idle session (nothing runs there yet);
 *   3. this server deletes its own record (it can never start the session again);
 *   4. only then the other server resumes it, if it was mid-turn.
 * A failure before step 3 leaves the session here, stopped, with its transcript; after step 3 it lives there.
 */

/** The fields of a record that mean the same on the new server (everything about where and how it ran is rebuilt there). */
export const KEEP = ['title', 'prompt', 'model', 'effort', 'createdAt', 'startedAt', 'endedAt', 'costUsd', 'turns', 'tokens', 'files', 'lastText', 'startMode', 'ownerMode', 'pinnedAt', 'tags', 'goal', 'lastGoal', 'goalSent'] as const

export interface Handover { id: string; path: string; sdkSessionId: string; rec: Partial<Record<(typeof KEEP)[number], unknown>>; events: CodeEvent[]; wasRunning: boolean }

/** The server that owns the computer this session runs on (linking to it first if need be), or a plain reason it cannot move. */
export async function moveTarget(ctx: Ctx, s: Rec, by: string): Promise<PeerRow> {
  if (!s.machineId || isServerMachine(ctx, s.machineId)) throw new HttpError(409, 'This session runs on this computer, so this computer owns it.')
  const p = peerForMachine(ctx, s.machineId) ?? (await linkMachine(ctx, s.machineId, by))
  if (!p) throw new HttpError(409, `${machineLabel(ctx, s.machineId)} has no Tabs server this one can link to, so the session stays here. Link it in Settings > Serving.`)
  return p
}

export function handoverOf(ctx: Ctx, s: Rec, wasRunning: boolean): Handover {
  if (!s.sdkSessionId) throw new HttpError(409, 'This session has not started yet, so there is nothing to move. Start it on the other computer instead.')
  const r: Handover['rec'] = {}
  for (const k of KEEP) if (s[k] !== undefined) r[k] = s[k]
  const evs: CodeEvent[] = []
  for (let after = 0; ;) { const page = events(ctx, s.id, after, 1000); if (!page.length) break; evs.push(...page); after = page[page.length - 1]!.seq }
  return { id: s.id, path: s.cwd, sdkSessionId: s.sdkSessionId, rec: r, events: evs, wasRunning }
}

/** This server's half. */
export async function moveSession(ctx: Ctx, id: string, by: string): Promise<{ peer: string; machine: string }> {
  const s = sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session on this server')
  const peer = await moveTarget(ctx, s, by)
  const wasRunning = s.state === 'running' || s.state === 'waiting' // mid-turn: resumed on the other server; an idle process is only closed
  await stopConfirmed(ctx, id) // 1
  const now = sessions(ctx).get(id) ?? s
  const body = handoverOf(ctx, now, wasRunning)
  const r = await relayJson(ctx, peer, 'POST', '/api/claude-code/accept-session', body) // 2
  if (!r.ok) throw new HttpError(r.status === 502 ? 503 : 409, `${peer.name} did not take the session (${r.message}). It stays here, stopped; nothing was lost.`)
  ctx.inbox.retract(`code:${id}`) // 3
  sessions(ctx).del(id)
  dropAll(ctx, id)
  dropJobFiles(ctx, id)
  keepStarting(ctx, id, undefined)
  ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
  ctx.audit.log('claude_code_session_moved', id, { to: peer.id, name: peer.name, events: body.events.length, wasRunning, by })
  if (wasRunning) { const g = await relayJson(ctx, peer, 'POST', `/api/claude-code/sessions/${id}/resume`, {}); if (!g.ok) ctx.audit.log('claude_code_move_resume_failed', id, { reason: g.message }) } // 4
  return { peer: peer.id, machine: peer.machine?.label ?? peer.name }
}

/** The receiving half (`POST /api/claude-code/accept-session`, owner or a code-scoped link): step 2. The session arrives idle; this server's own `claude --resume` starts only when told. */
export async function acceptSession(ctx: Ctx, h: Handover): Promise<{ id: string }> {
  if (!h.sdkSessionId || !h.path || !Array.isArray(h.events)) throw new HttpError(400, 'Not a session handover')
  const had = sessions(ctx).get(h.id)
  if (had) {
    // The sender never heard that it arrived (it slept, or changed network) and is moving it again. Taken again only if nothing was done with it here: its transcript is still part of what arrives.
    const sent = new Map(h.events.map((e) => [e.seq, JSON.stringify(e)]))
    const untouched = had.sdkSessionId === h.sdkSessionId && had.state === 'idle' && !had.live && events(ctx, h.id, 0, h.events.length + 1).every((e) => sent.get(e.seq) === JSON.stringify(e))
    if (!untouched) throw new HttpError(409, 'This server already has that session')
    writeEvents(ctx, h.id, h.events)
    ownedHere(ctx, h.id)
    return { id: h.id }
  }
  const { repo } = await addRepo(ctx, h.path)
  const made = await create(ctx, { agentId: ctx.agents.ensureMain().id, source: 'user', origin: 'user', repoId: repo.id, prompt: '', title: String(h.rec.title ?? 'Moved session'), bots: [], worktree: 'none' }, h.id)
  if ('needsConfirmation' in (made as object)) throw new HttpError(409, 'This server asked for confirmation (low memory). Try again.')
  const rec = made as Rec
  Object.assign(rec, Object.fromEntries(KEEP.filter((k) => h.rec[k] !== undefined).map((k) => [k, h.rec[k]])))
  rec.sdkSessionId = h.sdkSessionId // set after create: `create` with a resume id would start `claude` at once, and nothing may run here until the old server has let go
  rec.state = 'idle'; rec.live = false
  sessions(ctx).put(rec)
  writeEvents(ctx, rec.id, h.events)
  forgetDeleted(ctx, rec.id)
  ownedHere(ctx, rec.id)
  return { id: rec.id }
}

/** The moved transcript replaces whatever is there, seq and time unchanged. */
function writeEvents(ctx: Ctx, id: string, evs: CodeEvent[]): void {
  ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
  const ins = ctx.db.prepare('INSERT OR REPLACE INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)')
  for (const e of evs) ins.run(id, e.seq, JSON.stringify(e))
}
