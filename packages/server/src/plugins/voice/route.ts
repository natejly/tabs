import { VOICE_PROSE_INSTRUCTION, wantsSpokenReply, type VoiceModelMode } from '@boathouse/protocol'
import type { Agent, SendPromptRequest } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { cachedModels } from '../../providers/keys.js'
import { providerOf } from '../../providers/models.js'
import { agentForTurn } from '../../turnhooks.js'

// ponytail: keyword screen, not a classifier; anything unsure goes to the Bot's own model. Upgrade to a tiny router model if it misroutes.
const NEEDS_TOOLS = /\b(calendar|email|e-mail|mail|inbox|schedule|meeting|search|google|find|look\s?up|check|remind|reminder|send|write|draft|read|open|file|folder|run|remember|recall|save|note|weather|news|price|stock|score|today|tomorrow|tonight|yesterday|this (week|morning|afternoon)|next (week|month)|what'?s on|what is on|how much|how many|download|install|create|make|delete|book|order|buy|call|text|message|summari[sz]e|translate|research|code|build|fix|debug|task|todo|list)\b/i

export function routeVoiceModel(o: { mode: VoiceModelMode; text: string; botModel: string; /** The Background model (`settings.lowModel(bot)`). */ low: string; known?: string[]; /** The lookup already ran; only the spoken answer is left. */ lookup?: boolean; /** Real work: the voice only acknowledges and names the task. */ handoff?: boolean }): { model: string; fast: boolean } {
  const same = { model: o.botModel, fast: false }
  const fast = o.low
  if (!fast || fast === o.botModel || o.mode === 'same' || providerOf(fast) !== providerOf(o.botModel)) return same // another provider's model would not continue the Bot's session
  if (o.known?.length && !o.known.includes(fast)) return same // the account cannot run it
  const t = o.text.trim()
  const words = t.split(/\s+/).filter(Boolean).length
  // Fast forces the small model for any length, but an ask that smells of tools still goes to the Bot's own model (the loop also escalates if the small one reaches for a tool).
  // A lookup whose tool already ran, or a handoff the main chat will do, only needs a short spoken line.
  const light = o.lookup || o.handoff
  if (!t || (o.mode === 'auto' && !light && (words > 14 || t.length > 120))) return same
  if (!light && (/https?:\/\/|www\.|\w+\.\w{2,}\/|[\\/~]\w/.test(t) || (t.match(/\d/g)?.length ?? 0) > 3 || NEEDS_TOOLS.test(t))) return same
  return { model: fast, fast: true }
}

/** Prose rule for a turn whose reply will be spoken. Absent on an ordinary typed turn. */
export function spokenPreface(voice: boolean, text: string): string | undefined {
  return voice || wantsSpokenReply(text) ? VOICE_PROSE_INSTRUCTION : undefined
}

/** The per-turn note after the owner cut a spoken reply short: only what was actually played, so the Bot does not assume the rest was heard. */
export function heardNote(heard: string): string {
  const h = heard.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(-600)
  return `<heard>The owner interrupted your last spoken reply. ${h ? `They heard only up to: "${h}"` : 'They heard none of it'}. Do not assume they heard the rest.</heard>`
}

/** The voice plugin's `turnRoute`: a spoken turn on a free Bot may run on the small model; every user turn gets the spoken-prose rule when its reply will be spoken. */
export function voiceTurnRoute(ctx: Ctx, t: { agent: Agent; req: SendPromptRequest; busy: boolean }): { turnModel?: string; preface?: string; note?: string } {
  const { agent, req } = t
  const view = agent.kind === 'bot' ? agentForTurn(ctx, agent, agent.currentSessionId) : agent // a spoken turn follows this chat's model pick: the fast model stays on the pick's provider
  const botModel = ctx.settings.modelFor(view)
  const fast = req.voice && agent.kind === 'bot' && !t.busy ? routeVoiceModel({ mode: req.voice.model, text: req.text, botModel, low: ctx.settings.lowModel(view), known: cachedModels(ctx, providerOf(botModel)) }) : undefined
  const preface = spokenPreface(!!req.voice, req.text)
  return { ...(fast?.fast ? { turnModel: fast.model } : {}), ...(preface ? { preface } : {}), ...(req.voice?.heard !== undefined ? { note: heardNote(req.voice.heard) } : {}) }
}
