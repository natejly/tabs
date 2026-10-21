import { REVIEWER_MODEL, type VoiceModelMode } from '@grokbot/protocol'
import { providerOf } from './providers/models.js'

/** The small model of each provider. Never another provider's: that would reset the Bot's session. */
const FAST: Record<string, string> = { anthropic: REVIEWER_MODEL, openai: 'openai:gpt-5-mini' }

// ponytail: keyword screen, not a classifier; anything unsure goes to the Bot's own model. Upgrade to a tiny router model if it misroutes.
const NEEDS_TOOLS = /\b(calendar|email|e-mail|mail|inbox|schedule|meeting|search|google|find|look\s?up|check|remind|reminder|send|write|draft|read|open|file|folder|run|remember|recall|save|note|weather|news|price|stock|score|today|tomorrow|tonight|yesterday|this (week|morning|afternoon)|next (week|month)|what'?s on|what is on|how much|how many|download|install|create|make|delete|book|order|buy|call|text|message|summari[sz]e|translate|research|code|build|fix|debug|task|todo|list)\b/i

export function routeVoiceModel(o: { mode: VoiceModelMode; text: string; botModel: string }): { model: string; fast: boolean } {
  const same = { model: o.botModel, fast: false }
  const fast = FAST[providerOf(o.botModel)]
  if (!fast || fast === o.botModel || o.mode === 'same') return same
  if (o.mode === 'fast') return { model: fast, fast: true }
  const t = o.text.trim()
  const words = t.split(/\s+/).filter(Boolean).length
  if (!t || words > 14 || t.length > 120) return same
  if (/https?:\/\/|www\.|\w+\.\w{2,}\/|[\\/~]\w/.test(t) || (t.match(/\d/g)?.length ?? 0) > 3 || NEEDS_TOOLS.test(t)) return same
  return { model: fast, fast: true }
}
