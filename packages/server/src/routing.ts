import { regexTest } from './util.js'
import { OPENAI_DEFAULT, providerOf, tierModel as providerTier } from './providers/models.js'

export type Tier = 'low' | 'medium' | 'high'
/** Fixed by job type: the Bot's prompt text never picks a tier. */
export const JOB_TIERS = { lookup: 'low', summarize: 'low', research: 'medium', data: 'medium', writing: 'medium', code: 'high', general: 'high' } as const satisfies Record<string, Tier>
export type JobType = keyof typeof JOB_TIERS
export const JOB_TYPES = Object.keys(JOB_TIERS) as JobType[]
export interface Check { json?: boolean; contains?: string[]; pattern?: string }

const medium = (p: string): string | undefined => (p === 'claude-cli' ? providerTier('claude-cli', 'medium') : p === 'openai' ? OPENAI_DEFAULT : undefined) // read at use: the Claude tier follows the live model list; // keyed by providerOf(): 'anthropic' and 'fireworks' ids read as claude-cli now, so a Haiku Bot's medium job never got the default model

/** `low` is the Background model (`settings.lowModel(bot)`). Medium stays on the Bot's provider (a cross-provider model would reset its session); a provider without an entry keeps the Bot's model. */
export function tierModel(tier: Tier, botModel: string, low: string): string {
  return tier === 'low' ? low : (tier === 'medium' ? medium(providerOf(botModel)) : botModel) ?? botModel
}

/** Ordered attempts (an explicit `model` makes it one): a validated job tries low then medium (one attempt if they resolve alike); anything else runs once on its type's tier. */
export function routeJob(o: { job: JobType; validated: boolean; botModel: string; low: string; model?: string }): { tier: Tier; model: string }[] {
  if (o.model) return [{ tier: JOB_TIERS[o.job], model: o.model }] // an explicit model beats the tier; one attempt, a stronger tier is not the owner's pick
  const tiers: Tier[] = o.validated ? ['low', 'medium'] : [JOB_TIERS[o.job]]
  const out: { tier: Tier; model: string }[] = []
  for (const tier of tiers) {
    const model = tierModel(tier, o.botModel, o.low)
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
