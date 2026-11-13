import type { Agent, BotFile, Crew } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { Coll } from '../../db.js'
import { kvGet, kvSet } from '../../db.js'
import { uid } from '../../util.js'
import { crews, floorDefaults } from './store.js'

/** Pre-crew shapes, read raw (the protocol types no longer carry them). */
type LegacySection = { id: string; name: string; color: Crew['color']; collapsed?: boolean; instructions?: string; createdAt: number }
type RawAgent = Omit<Agent, 'kind'> & { sectionId?: string; kind: string; memberAgentIds?: string[] }

/**
 * Sections become crews (same id, members, instructions; their files keep working through the id), and group chats ("rooms") become
 * crews whose thread is the room's transcript. A room's crew takes the room's id, so every old link and the transcript rows resolve
 * unchanged; the room's Agent row is deleted. Idempotent and crash-safe: each step writes the crew before it removes the old row, so
 * a run that dies half-way is finished by the next boot.
 */
export function migrateCrews(ctx: Ctx): void {
  const raw = new Coll<RawAgent>(ctx.db, 'agents')
  const all = raw.list()
  const botIds = new Set(all.filter((a) => a.kind !== 'room').map((a) => a.id))

  const legacy = ctx.store<LegacySection>('sections')
  for (const s of legacy.list()) {
    if (!crews(ctx).get(s.id)) {
      crews(ctx).put({
        id: s.id, name: s.name, color: s.color, collapsed: !!s.collapsed,
        memberIds: all.filter((a) => a.sectionId === s.id && a.kind !== 'room').map((a) => a.id),
        instructions: s.instructions ?? '', threadSessionId: uid(), createdAt: s.createdAt, ...floorDefaults(all.filter((a) => a.sectionId === s.id && a.kind !== 'room').map((a) => a.id)),
      })
    }
    legacy.del(s.id)
  }

  for (const a of all) {
    if (a.kind === 'room') {
      // Members keep their per-Bot model history and read cursor under the crew's key names. Copied first, and on every run until the room row is gone,
      // so a crash between the steps cannot lose a cursor (a lost one would make every member re-read the whole thread).
      for (const m of a.memberAgentIds ?? []) {
        const k = `${a.currentSessionId}:${m}`
        const cur = kvGet(ctx.db, `room-cursor:${k}`)
        if (cur !== undefined && kvGet(ctx.db, `crew-cursor:${k}`) === undefined) kvSet(ctx.db, `crew-cursor:${k}`, cur)
      }
      if (!crews(ctx).get(a.id)) {
        crews(ctx).put({
          id: a.id, name: a.name, color: 'blue', collapsed: false,
          memberIds: (a.memberAgentIds ?? []).filter((m) => botIds.has(m)),
          instructions: a.instructions ?? '', threadSessionId: a.currentSessionId, createdAt: a.createdAt, ...floorDefaults((a.memberAgentIds ?? []).filter((m) => botIds.has(m))),
        })
      }
      raw.del(a.id)
    } else if (a.sectionId !== undefined) {
      const { sectionId, ...rest } = a
      raw.put({ ...rest, ...(a.homeCrewId ? {} : { homeCrewId: sectionId }) } as RawAgent)
    }
  }

  // Section files keep their id and owner (the crew has the section's id); only the spelling of the owner kind changes.
  // Read from the table, not the file store: files may already live on disk (files' own migration reads either spelling, so the order of the two does not matter).
  const rows = ctx.store<BotFile>('files')
  for (const f of rows.list()) if ((f.ownerKind as string | undefined) === 'section') rows.put({ ...f, ownerKind: 'crew' })
}

/** Crews from before the floor manager get a lead (the first member), One voice and everyone taking part. Idempotent: only missing or dangling fields change. */
export function backfillFloor(ctx: Ctx): void {
  for (const c of crews(ctx).list()) {
    const raw = c as Partial<Crew> & Crew
    const lead = c.memberIds.includes(raw.leadId) ? raw.leadId : (c.memberIds[0] ?? '')
    if (raw.leadId === lead && raw.style && raw.discussRounds && raw.participation) continue
    crews(ctx).put({ ...c, leadId: lead, style: raw.style ?? 'one-voice', discussRounds: raw.discussRounds ?? 2, participation: raw.participation ?? {} })
  }
}

/** Bots from before the Bench: last active = their newest message, else when they were made (so nothing starts out fresh by accident). */
export function backfillActivity(ctx: Ctx): void {
  for (const a of ctx.agents.list()) {
    if (a.lastActiveAt) continue
    const last = ctx.tx.page(a.id, undefined, 1)[0]
    new Coll<Agent>(ctx.db, 'agents').put({ ...a, lastActiveAt: last?.createdAt ?? a.createdAt })
  }
}
