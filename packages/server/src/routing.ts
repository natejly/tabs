import { DEFAULT_MODEL } from '@boathouse/protocol'
import { regexTest } from './util.js'
import { FAST, OPENAI_DEFAULT, providerOf, tierModel as providerTier } from './providers/models.js'

export type Tier = 'low' | 'medium' | 'high'
/** Fixed by job type: the Bot's prompt text never picks a tier. */
export const JOB_TIERS = { lookup: 'low', summarize: 'low', research: 'medium', data: 'medium', writing: 'medium', code: 'high', general: 'high' } as const satisfies Record<string, Tier>
export type JobType = keyof typeof JOB_TIERS
export const JOB_TYPES = Object.keys(JOB_TIERS) as JobType[]
export interface Check { json?: boolean; contains?: string[]; pattern?: string }

const MEDIUM: Record<string, string> = { anthropic: DEFAULT_MODEL, openai: OPENAI_DEFAULT, fireworks: providerTier('fireworks', 'medium') }

/** Same provider as the Bot always (a cross-provider model would reset its session); a provider without an entry keeps the Bot's model. */
export function tierModel(tier: Tier, botModel: string): string {
  const p = providerOf(botModel)
  return (tier === 'low' ? FAST[p] : tier === 'medium' ? MEDIUM[p] : botModel) ?? botModel
}

/** Ordered attempts: a validated job tries low then medium (one attempt if they resolve alike); anything else runs once on its type's tier. */
export function routeJob(o: { job: JobType; validated: boolean; botModel: string }): { tier: Tier; model: string }[] {
  const tiers: Tier[] = o.validated ? ['low', 'medium'] : [JOB_TIERS[o.job]]
  const out: { tier: Tier; model: string }[] = []
  for (const tier of tiers) {
    const model = tierModel(tier, o.botModel)
    if (!out.some((a) => a.model === model)) out.push({ tier, model })
  }
  return out
}

export function checkOutput(text: string, c: Check): { ok: boolean; why?: string } {
  const t = text.trim()
  if (!t) return { ok: false, why: 'empty output' }
  if (c.json) try { JSON.parse(t) } catch { return { ok: false, why: 'not valid JSON' } }
  const miss = c.contains?.find((s) => !text.includes(s))
  if (miss !== undefined) return { ok: false, why: `missing "${miss}"` }
  if (c.pattern) {
    try { if (!regexTest(c.pattern, '', text)) return { ok: false, why: 'pattern did not match' } } catch { return { ok: false, why: 'invalid pattern' } }
  }
  return { ok: true }
}
