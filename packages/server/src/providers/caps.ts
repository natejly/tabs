import { isLocalRun } from '@boathouse/protocol'
import type { AnyProviderId, ModelCapsInfo } from '@boathouse/protocol'
import { OPENAI_MODELS, priceOf, splitModel } from './models.js'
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
  /** A tool result that carries an image reaches the model (the computer tool's screenshots). Cursor and Grok: false until a live round trip passes. */
  imageResults: boolean
  /** Can be held to a JSON schema. `review()` on the Chat Completions and OpenAI wires sends the schema only when true, else asks for text JSON. */
  structuredOutput: boolean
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
/** Last resort for a local model nobody reported a window for: small local models are the common case, and a 200K guess would never trim before the server overflows. */
export const LOCAL_DEFAULT_WINDOW = 32_768
/**
 * Context window by model family on the full `provider:id`; first match wins. Claude ids resolve to `claude-cli:` (the plan is the only
 * Claude path; splitModel rewrites `anthropic:` and bare ids), so both prefixes are matched.
 * Sources: the Claude Code 2.1.334 bundle's model catalog (context.window per model) and platform.claude.com/docs/en/models/overview
 * (read 2026-12-02). Opus/Sonnet 4.6 are 1M on the API but 200K in the CLI unless `[1m]`; the plan runs through the CLI, so 4.6 needs the suffix.
 */
const CLAUDE = /^(?:anthropic|claude-cli):claude-/
const WINDOWS: [RegExp, number][] = [
  [/\[1m\]/i, 1_000_000],
  [new RegExp(CLAUDE.source + '(?:(?:fable|mythos)-5|opus-(?:4-[7-9]|[5-9])|sonnet-[5-9]|haiku-5-5)'), 1_000_000],
  [/^openai:gpt-6/, 1_050_000],
]
/** The OpenAI catalog's documented window for an id, else the table above. */
const tableWindow = (full: string, provider: string, id: string): number | undefined =>
  (provider === 'openai' ? OPENAI_MODELS.find((m) => m.id === id)?.ctx : undefined) ?? WINDOWS.find(([re]) => re.test(full))?.[1]
/**
 * Image reading by model family, for models served by a host that publishes no modality of its own (fireworks, local, custom endpoints).
 * Anchored on the last path segment (a hosted `google/gemini-2.5-flash` is matched as `gemini-2.5-flash`); first match wins.
 * `true` = reads images, `false` = a known text-only family, no match = unknown (reads as "no" on the wire, "unknown" in the picker).
 * The owner's per-model override and the host's own model list both beat this table.
 */
const W = '(?:$|[-_.:/0-9])' // a word edge: end of id or a separator, so `vl` never matches inside `shelvl`
export const VISION_IDS: [RegExp, boolean][] = [
  [/^gemma-?3[-:_](?:1b|270m)(?![0-9a-z])/, false], // the two text-only Gemma 3 sizes; 4b, 12b, 27b and gemma3n read images
  [/^gemma-?3/, true], [/^qwen[0-9p.]*-?vl(?![a-z])/, true], [/^(?:bak)?llava/, true], [/^llama-?v?3[.p]2-.*vision/, true], [/^llama-?4/, true],
  [/^pixtral/, true], [/^minicpm-?v/, true], [/^internvl/, true], [/^moondream/, true], [/^mistral-small-?(?:3\.[1-9]|[4-9])/, true],
  [/^gpt-4o/, true], [/^gpt-4\.1/, true], [/^gpt-[56]/, true], [/^claude/, true], [/^gemini/, true],
  [new RegExp(`(?:^|[-_.:])(?:vl|vision|scout|maverick)${W}`), true],
  // Known text-only families (the vision rows above win for their vision variants).
  [/^(?:mistral-?7b|mixtral|mistral-nemo|codestral|llama-?v?[23]|codellama|qwen|deepseek|phi-?[0-9]|gpt-oss|gpt-[34]|o[0-9]|yi-|command-r|starcoder|granite|smollm|olmo|kimi|minimax)/, false],
]
/** Reasoning-effort support by model family (OpenAI ids). */
export const REASONING_IDS: RegExp[] = [/^(o\d|gpt-[56])/]
/** Match an id against a family table on its last path segment, lowercased. `undefined` = no family matched. */
export function matchesFamily(table: [RegExp, boolean][], id: string): boolean | undefined {
  const seg = id.slice(id.lastIndexOf('/') + 1).toLowerCase().replace(/\.gguf$/, '')
  return table.find(([re]) => re.test(seg))?.[1]
}
const reasoningId = (id: string): boolean => REASONING_IDS.some((re) => re.test(id))

type Base = Omit<ModelCaps, 'contextWindow' | 'priceIn' | 'priceOut' | 'vision' | 'imageResults'> & {
  /** undefined = no table row says: the family table decides (see resolve). */
  vision?: boolean
  /** undefined = follows the resolved `vision`. */
  imageResults?: boolean
}
const WIRE_OFF = { contextEditing: false, cacheBreakpoints: false, toolSearch: false }
/** Per built-in provider and model id. A provider that is not built in is a custom OpenAI-compatible endpoint. */
function base(provider: AnyProviderId, id: string): Base {
  switch (provider) {
    case 'anthropic': return { vision: true, imageResults: true, structuredOutput: true, documents: true, tools: true, parallelTools: true, reasoning: true, promptCache: true, contextEditing: true, cacheBreakpoints: true, toolSearch: true }
    case 'claude-cli': return { vision: true, imageResults: true, structuredOutput: true, documents: false, tools: true, parallelTools: true, reasoning: true, promptCache: true, ...WIRE_OFF }
    // Cursor / Grok chat: text and Tabs tools over MCP; no image or PDF goes in (the prompt names an image only), no effort knob, no prompt cache. Nothing shows their CLIs pass an image tool result on, so imageResults stays false until a live round trip passes.
    case 'cursor': case 'grok': return { vision: false, imageResults: false, structuredOutput: false, documents: false, tools: true, parallelTools: false, reasoning: false, promptCache: false, ...WIRE_OFF }
    case 'openai': return { vision: id ? true : false, imageResults: id ? true : false, // every catalog id reads images; no id named, nothing is claimed
 structuredOutput: true, documents: false, tools: true, parallelTools: true, reasoning: reasoningId(id), promptCache: true, ...WIRE_OFF }
    case 'fireworks': return { structuredOutput: false, documents: false, tools: true, parallelTools: true, reasoning: true, promptCache: false, ...WIRE_OFF }
    default: return { structuredOutput: false, documents: false, tools: true, parallelTools: false, reasoning: false, promptCache: false, ...WIRE_OFF } // local and custom endpoints
  }
}

/** Wire-level flags for a provider before any model is known (tool-list shaping happens per provider). */
export const providerCaps = (provider: AnyProviderId): ModelCaps => {
  const b = base(provider, '')
  return { contextWindow: DEFAULT_WINDOW, ...b, vision: b.vision ?? false, imageResults: b.imageResults ?? b.vision ?? false }
}

/** Models whose host refused `response_format` this process: they get text JSON from then on. Never written to settings. */
const textOnly = new Set<string>()
export function learnTextJson(model: string): void { const { provider, id } = splitModel(model); textOnly.add(`${provider}:${id}`) }
/** Test hook. */
export const resetLearnedForTest = (): void => textOnly.clear()

export function capsOf(model: string): ModelCaps {
  return resolve(model).caps
}

function resolve(model: string): { caps: ModelCaps; from: ModelCapsInfo['from']; visionKnown: boolean } {
  const { provider, id } = splitModel(model)
  const full = `${provider}:${id}`
  const b = base(provider, id), o = overrideOf(full) ?? overrideOf(model), l = listedModel(full) ?? listedModel(model)
  const table = tableWindow(full, provider, id)
  const price = priceOf(full)
  const fam = b.vision === undefined ? matchesFamily(VISION_IDS, id) : b.vision
  const vision = o?.vision ?? l?.vision ?? fam
  const visionKnown = vision !== undefined
  // override > the host's list > the table > the default, and where it came from
  const pick = <K extends 'tools' | 'documents' | 'parallelTools' | 'imageResults' | 'structuredOutput'>(k: K, listed: boolean | undefined, dflt: boolean): { v: boolean; src: 'override' | 'provider' | 'built-in' } =>
    o?.[k] !== undefined ? { v: o[k]!, src: 'override' } : listed !== undefined ? { v: listed, src: 'provider' } : { v: dflt, src: 'built-in' }
  const tools = pick('tools', l?.tools, b.tools), documents = pick('documents', undefined, b.documents), parallel = pick('parallelTools', undefined, b.parallelTools)
  const imageResults = pick('imageResults', undefined, (b.imageResults ?? true) && !!vision) // a base of false (Cursor, Grok) stays false; otherwise images in results need a model that reads images
  const structuredPicked = pick('structuredOutput', undefined, b.structuredOutput)
  // the owner's override wins; a refusal this process saw beats the table (session only, never stored)
  const structured: { v: boolean; src: 'override' | 'provider' | 'built-in' | 'learned' } = structuredPicked.src !== 'override' && textOnly.has(full) ? { v: false, src: 'learned' } : structuredPicked
  const from: ModelCapsInfo['from'] = {
    contextWindow: o?.contextWindow ? 'override' : l?.contextWindow ? 'provider' : table ? 'built-in' : 'default',
    vision: o?.vision !== undefined ? 'override' : l?.vision !== undefined ? 'provider' : visionKnown ? 'built-in' : 'unknown',
    reasoning: o?.reasoning !== undefined ? 'override' : 'built-in',
    price: o?.priceIn !== undefined || o?.priceOut !== undefined ? 'override' : !price ? 'none' : (l?.priceIn !== undefined || l?.priceOut !== undefined) ? 'provider' : 'built-in',
    tools: tools.src, documents: documents.src, parallelTools: parallel.src, imageResults: imageResults.src, structuredOutput: structured.src,
  }
  const { vision: _v, imageResults: _i, ...rest } = b
  return {
    from, visionKnown,
    caps: {
      ...rest,
      contextWindow: o?.contextWindow ?? l?.contextWindow ?? table ?? (isLocalRun(provider) ? LOCAL_DEFAULT_WINDOW : DEFAULT_WINDOW),
      vision: !!vision, imageResults: imageResults.v, tools: tools.v, documents: documents.v, parallelTools: parallel.v, structuredOutput: structured.v,
      reasoning: o?.reasoning ?? b.reasoning,
      ...(price ? { priceIn: price.in, priceOut: price.out } : {}),
    },
  }
}

/** For the Models page: the caps plus where each value came from. */
export function capsInfo(model: string): ModelCapsInfo {
  const { caps: c, from, visionKnown } = resolve(model)
  return { model, contextWindow: c.contextWindow, vision: c.vision, visionKnown, documents: c.documents, tools: c.tools, parallelTools: c.parallelTools, imageResults: c.imageResults, structuredOutput: c.structuredOutput, reasoning: c.reasoning, promptCache: c.promptCache, ...(c.priceIn !== undefined ? { priceIn: c.priceIn, priceOut: c.priceOut } : {}), from }
}
