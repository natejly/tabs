import { DEFAULT_MEETING_PREFS, type MeetingPrefs } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { FAST, providerOf } from '../../providers/models.js'

const KEY = 'meetings.prefs'
const Shape = { notesModel: z.string().max(100), summary: z.boolean(), liveExpand: z.boolean(), liveAnswers: z.boolean(), diarize: z.boolean(), assistModel: z.string().max(100), autoAnswer: z.boolean(), fastSilenceMs: z.number().int().min(300).max(2000), questionCheck: z.enum(['off', 'local', 'openai']) }
const Patch = z.object(Shape).partial()

const SYNCED = 'meetings.prefs_synced'
/** The entries of a stored prefs object that pass Shape; anything else (unknown key, wrong type, non-object) is dropped. */
const valid = (raw: unknown): Record<string, unknown> =>
  Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([k, v]) => k in Shape && Shape[k as keyof typeof Shape].safeParse(v).success))

/** Per key: settings.plugins.meetings, else the kv blob an older build wrote, else the default. */
export function meetingPrefs(ctx: Ctx): MeetingPrefs {
  let kv: unknown = {}
  try { kv = JSON.parse(kvGet(ctx.db, KEY) ?? '{}') } catch { /* defaults */ }
  return { ...DEFAULT_MEETING_PREFS, ...valid(kv), ...valid(ctx.settings.get().plugins?.meetings) }
}

/** Validate a partial update, store it, return the merged prefs. Throws a ZodError on a bad body. Also kept in kv so a rollback build still reads it. */
export function setMeetingPrefs(ctx: Ctx, patch: unknown): MeetingPrefs {
  const next = { ...meetingPrefs(ctx), ...Patch.parse(patch) }
  const json = JSON.stringify(next)
  kvSet(ctx.db, KEY, json)
  ctx.settings.put({ plugins: { meetings: next } })
  kvSet(ctx.db, SYNCED, json)
  return next
}

/** Boot: kv differs from the last copy (first run, or an older build wrote it after a rollback) -> kv is newer, copy its valid keys into settings.plugins.meetings. Idempotent; never deletes kv. */
export function syncMeetingPrefs(ctx: Ctx): void {
  const raw = kvGet(ctx.db, KEY)
  if (raw === undefined || raw === kvGet(ctx.db, SYNCED)) return
  let kv: unknown
  try { kv = JSON.parse(raw) } catch { return }
  const ok = valid(kv)
  if (Object.keys(ok).length) ctx.settings.put({ plugins: { meetings: ok } })
  kvSet(ctx.db, SYNCED, raw)
}

/** The model for notes, expansion, summaries and answers. */
export const notesModel = (ctx: Ctx): string => meetingPrefs(ctx).notesModel || ctx.settings.lowModel()

/** The model for live assist: the owner's pick, else the fast model of the Bot's provider. */
export const assistModel = (ctx: Ctx, agentId: string): string => {
  const a = ctx.agents.get(agentId)
  return meetingPrefs(ctx).assistModel || (a && FAST[providerOf(ctx.settings.modelFor(a))]) || ctx.settings.lowModel()
}
