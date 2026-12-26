import type { CodeEngineId } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { capsOf } from '../../providers/caps.js'
import { windowFor } from './ctxcalc.js'

/** How much history a handoff or a fork carries (after T3's handoffBudget.ts): the owner's cap in tokens, less when the target model's window is small. The new prompt is never the part that gives way. */
export const HANDOFF_TOKENS = { min: 1024, dflt: 16_000, max: 64_000 }
const UNKNOWN_WINDOW = 128_000
const BYTES = 4 // prose and tool output: about four bytes a token

/** The target model's context window, when this computer knows it. */
export function windowOf(engine: CodeEngineId, model: string | undefined): number | undefined {
  if (engine === 'claude-code') return model ? windowFor(model, undefined, model) : undefined
  return engine === 'codex' && model ? capsOf(`openai:${model}`).contextWindow : undefined
}

/** Bytes of transcript to carry. `task`: the new prompt, counted a token a byte, so an odd script cannot overrun the window. */
export function handoffBytes(o: { cap?: number; window?: number; task?: string }): number {
  const cap = Math.min(HANDOFF_TOKENS.max, Math.max(HANDOFF_TOKENS.min, o.cap ?? HANDOFF_TOKENS.dflt))
  const window = o.window ?? UNKNOWN_WINDOW
  const reserve = Math.min(Math.max(16_000, Math.ceil(window / 4)), Math.ceil(window / 2)) // room to work in
  return Math.max(HANDOFF_TOKENS.min, Math.min(cap, window - reserve - Buffer.byteLength(o.task ?? ''))) * BYTES
}

export const budgetFor = (ctx: Ctx, engine: CodeEngineId, model: string | undefined, task: string | undefined): number => handoffBytes({ cap: ctx.settings.get().codeHandoffTokens, window: windowOf(engine, model), task })
