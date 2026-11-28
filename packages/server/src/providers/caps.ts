import type { AnyProviderId, ModelCapsInfo } from '@boathouse/protocol'
import { isBuiltin, priceOf, splitModel } from './models.js'
import { listedModel, overrideOf } from './registry.js'

/**
 * What one model can do. The single source for every behaviour that used to be a provider-string check:
 * built-in tables, then what the provider's own model list said (context window, vision, price), then the owner's per-model overrides.
 */
export interface ModelCaps {
  contextWindow: number
  /** Reads images. When false the wire swaps an image for a text note and the owner is told. */
  vision: boolean
  /** Reads PDFs natively as `document` blocks. */
  documents: boolean
  tools: boolean
  /** Recorded for the picker's sake; no code gates on it yet. */
  parallelTools: boolean
  /** Takes a reasoning-effort parameter. Sent only when true. */
  reasoning: boolean
  promptCache: boolean
  /** USD per 1M tokens; undefined = no price known (cost counts as $0 and the UI says so). */
  priceIn?: number
  priceOut?: number
  /** Server-side context editing: the request-time context clearing stays off. Anthropic's wire only. */
  contextEditing: boolean
  /** Explicit `cache_control` breakpoints on history. Anthropic's wire only. */
  cacheBreakpoints: boolean
  /** Native deferred tool search (and scoped tool lists). Anthropic's wire only. */
  toolSearch: boolean
}

export const DEFAULT_WINDOW = 200_000
/** Context window by model family on the full `provider:id`; first match wins. */
const WINDOWS: [RegExp, number][] = [[/\[1m\]/i, 1_000_000], [/^anthropic:claude-(?:(?:fable|mythos)-5|opus-(?:4-[6-9]|[5-9])|sonnet-(?:4-[6-9]|[5-9])|haiku-5-5)/, 1_000_000], [/^openai:gpt-6/, 1_050_000]]
const VISION = /vl|vision|llava|maverick|scout|gemma-3/i
/** Custom endpoints serve anything, so the name guess is wider; the owner can correct it per model. */
const CUSTOM_VISION = /vl|vision|llava|maverick|scout|gemma-3|gpt-4o|gpt-4\.1|gpt-5|gpt-6|claude|gemini|pixtral|llama-?4|omni/i
const REASONING = /^(o\d|gpt-[56])/

type Base = Omit<ModelCaps, 'contextWindow' | 'priceIn' | 'priceOut'>
const WIRE_OFF = { contextEditing: false, cacheBreakpoints: false, toolSearch: false }
/** Per built-in provider and model id. A provider that is not built in is a custom OpenAI-compatible endpoint. */
function base(provider: AnyProviderId, id: string): Base {
  switch (provider) {
    case 'anthropic': return { vision: true, documents: true, tools: true, parallelTools: true, reasoning: true, promptCache: true, contextEditing: true, cacheBreakpoints: true, toolSearch: true }
    case 'claude-cli': return { vision: true, documents: false, tools: true, parallelTools: true, reasoning: true, promptCache: true, ...WIRE_OFF }
    // Text only: images and files are not forwarded through `opencode serve`'s prompt. Prices and windows come from the CLI's own model list.
    case 'opencode': return { vision: false, documents: false, tools: true, parallelTools: true, reasoning: false, promptCache: false, ...WIRE_OFF }
    case 'openai': return { vision: true, documents: false, tools: true, parallelTools: true, reasoning: REASONING.test(id), promptCache: true, ...WIRE_OFF }
    case 'fireworks': return { vision: VISION.test(id), documents: false, tools: true, parallelTools: true, reasoning: true, promptCache: false, ...WIRE_OFF }
    case 'local': return { vision: VISION.test(id), documents: false, tools: true, parallelTools: false, reasoning: false, promptCache: false, ...WIRE_OFF }
    default: return { vision: CUSTOM_VISION.test(id), documents: false, tools: true, parallelTools: false, reasoning: false, promptCache: false, ...WIRE_OFF }
  }
}

/** Wire-level flags for a provider before any model is known (tool-list shaping happens per provider). */
export const providerCaps = (provider: AnyProviderId): ModelCaps => ({ contextWindow: DEFAULT_WINDOW, ...base(provider, '') })

export function capsOf(model: string): ModelCaps {
  return resolve(model).caps
}

function resolve(model: string): { caps: ModelCaps; from: ModelCapsInfo['from'] } {
  const { provider, id } = splitModel(model)
  const full = `${provider}:${id}`
  const b = base(provider, id), o = overrideOf(full) ?? overrideOf(model), l = listedModel(full)
  const table = WINDOWS.find(([re]) => re.test(full))?.[1]
  const price = priceOf(full)
  const from: ModelCapsInfo['from'] = {
    contextWindow: o?.contextWindow ? 'override' : l?.contextWindow ? 'provider' : table ? 'built-in' : 'default',
    vision: o?.vision !== undefined ? 'override' : l?.vision !== undefined ? 'provider' : 'built-in',
    reasoning: o?.reasoning !== undefined ? 'override' : 'built-in',
    price: o?.priceIn !== undefined || o?.priceOut !== undefined ? 'override' : !price ? 'none' : !isBuiltin(provider) && (l?.priceIn !== undefined || l?.priceOut !== undefined) ? 'provider' : 'built-in',
  }
  return {
    from,
    caps: {
      ...b,
      contextWindow: o?.contextWindow ?? l?.contextWindow ?? table ?? DEFAULT_WINDOW,
      vision: o?.vision ?? l?.vision ?? b.vision,
      reasoning: o?.reasoning ?? b.reasoning,
      ...(price ? { priceIn: price.in, priceOut: price.out } : {}),
    },
  }
}

/** For the Models page: the caps plus where each value came from. */
export function capsInfo(model: string): ModelCapsInfo {
  const { caps: c, from } = resolve(model)
  return { model, contextWindow: c.contextWindow, vision: c.vision, documents: c.documents, tools: c.tools, parallelTools: c.parallelTools, reasoning: c.reasoning, promptCache: c.promptCache, ...(c.priceIn !== undefined ? { priceIn: c.priceIn, priceOut: c.priceOut } : {}), from }
}
