import { DEFAULT_MEETING_PREFS, REVIEWER_MODEL, type MeetingPrefs } from '@grokbot/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { providerOf } from '../../providers/models.js'
import { FAST } from '../../voiceRoute.js'

const KEY = 'meetings.prefs'
const Shape = { notesModel: z.string().max(100), summary: z.boolean(), liveExpand: z.boolean(), liveAnswers: z.boolean(), diarize: z.boolean(), assistModel: z.string().max(100), autoAnswer: z.boolean(), fastSilenceMs: z.number().int().min(300).max(2000), questionCheck: z.enum(['off', 'local', 'openai']) }
const Patch = z.object(Shape).partial()

/** Stored prefs merged over the defaults; unknown or mistyped keys are dropped. */
export function meetingPrefs(ctx: Ctx): MeetingPrefs {
  let raw: Record<string, unknown> = {}
  try { raw = JSON.parse(kvGet(ctx.db, KEY) ?? '{}') as Record<string, unknown> } catch { /* defaults */ }
  const ok = Object.entries(raw ?? {}).filter(([k, v]) => k in Shape && Shape[k as keyof typeof Shape].safeParse(v).success)
  return { ...DEFAULT_MEETING_PREFS, ...Object.fromEntries(ok) }
}

/** Validate a partial update, store it, return the merged prefs. Throws a ZodError on a bad body. */
export function setMeetingPrefs(ctx: Ctx, patch: unknown): MeetingPrefs {
  const next = { ...meetingPrefs(ctx), ...Patch.parse(patch) }
  kvSet(ctx.db, KEY, JSON.stringify(next))
  return next
}

/** The model for notes, expansion, summaries and answers. */
export const notesModel = (ctx: Ctx): string => meetingPrefs(ctx).notesModel || ctx.settings.get().reviewerModel

/** The model for live assist: the owner's pick, else the fast model of the Bot's provider. */
export const assistModel = (ctx: Ctx, agentId: string): string => {
  const a = ctx.agents.get(agentId)
  return meetingPrefs(ctx).assistModel || (a && FAST[providerOf(ctx.settings.modelFor(a))]) || REVIEWER_MODEL
}
