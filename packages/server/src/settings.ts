import { z } from 'zod'
import { AUTO_REVIEW_LIMITS, DEFAULT_SETTINGS, MODES, SURFACES } from '@grokbot/protocol'
import type { Agent, Mode, Settings, Surface } from '@grokbot/protocol'
import { kvGet, kvSet, type DB } from './db.js'
import { HttpError } from './util.js'

const rules = z.array(z.string().max(AUTO_REVIEW_LIMITS.maxChars)).max(AUTO_REVIEW_LIMITS.maxRules)
const patchSchema = z
  .object({
    model: z.string().min(1),
    effort: z.enum(['low', 'medium', 'high']),
    timezone: z.string().min(1),
    theme: z.enum(['dark', 'light']),
    autoReview: z
      .object({ isEnabled: z.boolean(), allowInstructions: rules, blockInstructions: rules })
      .partial(),
    approvalModes: z.record(z.enum(SURFACES as [Surface, ...Surface[]]), z.enum(MODES as [Mode, ...Mode[]])),
    budget: z.object({ dailyUsdPerBot: z.number().min(0).max(100_000), dailyUsdTotal: z.number().min(0).max(100_000) }).partial(),
  })
  .partial()
  .strict()

export class SettingsStore {
  constructor(private db: DB) {}

  get(): Settings {
    const raw = kvGet(this.db, 'settings')
    const s = raw ? (JSON.parse(raw) as Partial<Settings>) : {}
    return {
      ...DEFAULT_SETTINGS,
      ...s,
      autoReview: { ...DEFAULT_SETTINGS.autoReview, ...s.autoReview },
      approvalModes: { ...DEFAULT_SETTINGS.approvalModes, ...s.approvalModes },
      budget: { ...DEFAULT_SETTINGS.budget, ...s.budget },
    }
  }

  /** Merge a partial update; throws HttpError(400) when invalid (e.g. >20 rules or >1000 chars). */
  put(patch: unknown): Settings {
    const r = patchSchema.safeParse(patch)
    if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const cur = this.get()
    const p = r.data
    const next: Settings = {
      ...cur,
      ...p,
      autoReview: { ...cur.autoReview, ...p.autoReview },
      approvalModes: { ...cur.approvalModes, ...p.approvalModes },
      budget: { ...cur.budget, ...p.budget },
    }
    kvSet(this.db, 'settings', JSON.stringify(next))
    return next
  }

  /** H7 kill switch flag; deliberately not settable through put(). */
  setHalted(halted: boolean): void {
    kvSet(this.db, 'settings', JSON.stringify({ ...this.get(), halted }))
  }

  /** Per-Bot override, then global setting. */
  modeFor(agent: Agent, surface: Surface): Mode {
    return agent.approvalModes?.[surface] ?? this.get().approvalModes[surface]
  }
}
