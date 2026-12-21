import { isLocalRun, CUSTOM_ID_RE, DEFAULT_MODEL, PROVIDER_IDS, REVIEWER_MODEL, type AnyProviderId, type ModelInfo, type ProviderId, type UsagePriceOverride } from '@boathouse/protocol'
import { customProvider, listedFor, listedModel, overrideOf } from './registry.js'

/** True for a built-in provider id. */
export const isBuiltin = (p: string): p is ProviderId => (PROVIDER_IDS as string[]).includes(p)
/** Chat models that run on a coding CLI's own sign-in (`cursor-agent`, `grok`): not in PROVIDER_IDS, so no Record<ProviderId> grows a row, but splitModel must keep their prefix. */
export const CLI_CHAT_PROVIDERS = ['cursor', 'grok'] as const
export type CliChatProvider = (typeof CLI_CHAT_PROVIDERS)[number]
export const isCliChat = (p: string): p is CliChatProvider => (CLI_CHAT_PROVIDERS as readonly string[]).includes(p)
/**
 * '<provider>:<id>'; a bare id is anthropic's (back-compat). A slug-shaped prefix that is neither built-in nor a configured
 * custom provider is returned as-is, so the router can refuse it by name instead of silently calling Anthropic.
 */
export function splitModel(m: string): { provider: AnyProviderId; id: string } {
  const i = m.indexOf(':')
  const p = i > 0 ? m.slice(0, i) : ''
  if (isBuiltin(p) && p !== 'anthropic' && p !== 'fireworks') return { provider: p, id: m.slice(i + 1) }
  if (isCliChat(p)) return { provider: p, id: m.slice(i + 1) } // an unknown prefix means the Claude plan below: `cursor:` / `grok:` must never silently run Claude
  // Old rows (anthropic:, fireworks:, custom slugs, bare ids): API keys are gone, so they run on the Claude plan.
  const id = p === 'anthropic' ? m.slice(i + 1) : i < 0 ? m : ''
  return { provider: 'claude-cli', id: /^claude-/.test(id) ? id : 'claude-opus-5-5' }
}
/** Read-time migration: bare ids become anthropic:<id>. */
export const normModel = (m: string): string => {
  const s = splitModel(m)
  return `${s.provider}:${s.id}`
}
export const providerOf = (m: string): AnyProviderId => splitModel(m).provider

/** USD per million tokens; `cr`/`cw` = cache read / write as a fraction of `in`. */
export interface Price {
  in: number; out: number; cr: number; cw: number
  /** A prompt (input + cache tokens of one call) over `over` bills the whole call at this rate card instead. */
  long?: { over: number; in: number; out: number }
}
const A = (i: number, o: number, cr = 0.1, long?: Price['long']): Price => ({ in: i, out: o, cr, cw: 1.25, ...(long ? { long } : {}) })
/** Anthropic list prices, USD per 1M (2026-11-03). First match wins; an id matching none is unpriced, like unknown Fireworks ids. */
const ANTHROPIC: [RegExp, Price][] = [
  [/^claude-(fable|mythos)-5-2(?!\d)/i, A(8, 40, 0.025)],
  [/^claude-(fable|mythos)-/i, A(10, 50)],
  [/^claude-opus-5-5(?!\d)/i, A(4, 20, 0.05)],
  [/opus/i, A(5, 25)],
  [/^claude-sonnet-5-5(?!\d)/i, A(2, 10, 0.05)],
  [/^claude-sonnet-5(?!-\d{1,2}(?!\d))/i, A(2, 10)],
  [/sonnet/i, A(3, 15)],
  [/^claude-haiku-5-5(?!\d)/i, A(0.1, 0.5, 0.1, { over: 100_000, in: 0.5, out: 2.5 })],
  [/haiku/i, A(1, 5)],
]
// Cache writes 1.25x, reads 0.1x (0.05x on 6.1 Sol/Terra): OpenAI prompt-caching guide, read 2026-11-24.
const O = (i: number, o: number, cr = 0.1): Price => ({ in: i, out: o, cr, cw: 1.25 })
/**
 * The OpenAI catalog (developers.openai.com pricing + models, 2026-10-21). Only these ids are offered; order = picker order.
 * ctx = context window in tokens, from each model's page at developers.openai.com/api/docs/models/<id> (read 2026-12-02): 1,050,000 for
 * gpt-6*, gpt-5.6*, gpt-5.5 and gpt-5.4; 400,000 for gpt-5.4 mini/nano, gpt-5.2, gpt-5.1, gpt-5 and its mini/nano (every row also lists 128,000 max output).
 * ponytail: PDF input is not documented, so `documents` stays false in openaiCaps.
 */
interface OpenAiModel { id: string; label: string; hint?: string; in: number; out: number; latest: boolean; ctx?: number; cr?: number }
const M1 = 1_050_000, K400 = 400_000
export const OPENAI_MODELS: OpenAiModel[] = [
  { id: 'gpt-6-astra', label: 'GPT-6 Astra', hint: 'Most capable', in: 10, out: 50, latest: true, ctx: M1 },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', in: 2, out: 10, latest: true, ctx: M1, cr: 0.05 },
  // unverified: $1 / $5 per 1M from aggregators (2026-10-26 release); developers.openai.com pricing page is not fetchable as text. Vision and computer use: same openaiCaps as every row.
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', hint: 'Balanced', in: 1, out: 5, latest: true, ctx: M1, cr: 0.05 },
  { id: 'gpt-6-sol', label: 'GPT-6 Sol', in: 2, out: 10, latest: true, ctx: M1 },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', hint: 'Cheapest', in: 0.1, out: 0.5, latest: true, ctx: M1 },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', in: 4, out: 20, latest: false, ctx: M1 },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', in: 2, out: 12, latest: false, ctx: M1 },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', in: 0.2, out: 1.2, latest: false, ctx: M1 },
  { id: 'gpt-5.5', label: 'GPT-5.5', in: 5, out: 30, latest: false, ctx: M1 },
  { id: 'gpt-5.4', label: 'GPT-5.4', in: 2.5, out: 15, latest: false, ctx: M1 },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', in: 0.75, out: 4.5, latest: false, ctx: K400 },
  { id: 'gpt-5.4-nano', label: 'GPT-5.4 nano', in: 0.2, out: 1.25, latest: false, ctx: K400 },
  { id: 'gpt-5.2', label: 'GPT-5.2', in: 1.75, out: 14, latest: false, ctx: K400 },
  { id: 'gpt-5.1', label: 'GPT-5.1', in: 1.25, out: 10, latest: false, ctx: K400 },
  { id: 'gpt-5', label: 'GPT-5', in: 1.25, out: 10, latest: false, ctx: K400 },
  { id: 'gpt-5-mini', label: 'GPT-5 mini', in: 0.25, out: 2, latest: false, ctx: K400 },
  { id: 'gpt-5-nano', label: 'GPT-5 nano', in: 0.05, out: 0.4, latest: false, ctx: K400 },
]
export const OPENAI_DEFAULT = 'openai:gpt-6.1-terra'
/** The background model (activity line, summaries, role refinement, fast spoken turns): Terra too. */
export const OPENAI_CHEAP = 'openai:gpt-6.1-terra'
export const FIREWORKS_LOW = 'fireworks:accounts/fireworks/models/glm-5p3-flash'

/** Per-provider model tiers: medium = main chat, low = background work (reviewer, summaries, activity line, notes, fast voice turns). */
const TIERS: Record<ProviderId, { medium: string; low: string }> = {
  anthropic: { medium: DEFAULT_MODEL, low: 'anthropic:claude-sonnet-5-5' },
  openai: { medium: OPENAI_DEFAULT, low: OPENAI_CHEAP },
  fireworks: { medium: 'fireworks:accounts/fireworks/models/glm-5p3', low: FIREWORKS_LOW },
  local: { medium: 'local:default', low: 'local:default' },
  'claude-cli': { medium: 'claude-cli:claude-opus-5-5', low: 'claude-cli:claude-sonnet-5-5' },
}
/** Providers whose `prewarm` does something (a warm prompt cache, or a pre-spawned CLI process). */
export const warmable = (p: AnyProviderId): boolean => p === 'anthropic' || p === 'claude-cli'
const SIZE_WORD = /(?:^|[^a-z])(nano|tiny|mini|flash|haiku|small|lite)(?![a-z])/i
const BIG_WORD = /(?:^|[^a-z])(large|pro|max|opus|ultra|xl)(?![a-z])/i
const SIZE_B = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z])/i
/** Smaller is cheaper: a size word counts as 0.5, else the parameter count in the id or label; undefined = no hint. */
const sizeHint = (m: ModelInfo): number | undefined => {
  const s = `${m.id.slice(m.id.indexOf(':') + 1)} ${m.label}`
  if (SIZE_WORD.test(s)) return 0.5
  const n = SIZE_B.exec(s)?.[1]
  return n ? Number(n) : undefined
}
/** The cheapest model a provider last listed: cheapest priced, else the smallest size hint, else the first that is not a bigger sibling. undefined = no list cached. */
function listedLow(provider: AnyProviderId): string | undefined {
  const rows = listedFor(provider).filter((m) => isChatModel(m.id.slice(m.id.indexOf(':') + 1)))
  if (!rows.length) return undefined
  const cost = (m: ModelInfo): number => { const p = priceOf(m.id); return p ? p.in + p.out : Infinity }
  const priced = rows.filter((m) => cost(m) < Infinity).sort((a, b) => cost(a) - cost(b))
  if (priced.length) return priced[0]!.id
  const hinted = rows.filter((m) => sizeHint(m) !== undefined).sort((a, b) => sizeHint(a)! - sizeHint(b)!)
  if (hinted.length) return hinted[0]!.id
  return (rows.find((m) => !BIG_WORD.test(m.label) && !BIG_WORD.test(m.id)) ?? rows[0]!).id
}
/**
 * low = the cheapest model the provider last listed (Claude providers keep their table rows, which are their list); no list yet: the table.
 * medium = the table row of a built-in with one; a local or custom provider keeps its own model (no cheaper or pricier sibling to guess).
 */
export const tierModel = (provider: AnyProviderId, tier: 'medium' | 'low', own = ''): string => {
  if (!isBuiltin(provider)) return tier === 'low' ? listedLow(provider) ?? own : own
  if (tier === 'medium' && own && isLocalRun(provider)) return own // a local server has no medium row to move to: the Bot's own model
  if (tier === 'low' && provider !== 'anthropic' && provider !== 'claude-cli') return listedLow(provider) ?? TIERS[provider].low
  return TIERS[provider][tier]
}
/** Fireworks ids drop `accounts/<org>/(models|routers)/` for labels and the price table. */
const fwShort = (id: string) => id.replace(/^accounts\/[^/]+\/(?:models|routers)\//, '')
/** Fireworks serverless, USD per 1M (fireworks.ai/pricing + two aggregators, checked 2026-11-09). Exact ids only: a new model stays unpriced until added. No cache-write charge, so cw = 1. */
const F = (i: number, o: number, cached: number): Price => ({ in: i, out: o, cr: cached / i, cw: 1 })
const FIREWORKS: Record<string, Price> = {
  'glm-5p3': F(1.4, 4.4, 0.26), 'glm-5p3-fast': F(2.1, 6.6, 0.39), 'glm-5p3-flash': F(0.15, 0.5, 0.03),
}
const openAiModel = (id: string) => OPENAI_MODELS.find((m) => m.id === id)
const money = (n: number) => `$${n}`
const priceHint = (m: { in: number; out: number }) => `${money(m.in)} / ${money(m.out)} per 1M`

/** Non-chat OpenAI calls. Embeddings: per input token. Audio rows are estimates (the ledger has no seconds/chars column): transcribe ~ $0.006/min as tokens; tts `in` is per estimated text token, blended with the audio out (~$0.015/min). */
const AUX: Record<string, Price> = {
  'text-embedding-3-small': O(0.02, 0), 'text-embedding-3-large': O(0.13, 0),
  'gpt-transcribe': O(2.5, 10), 'gpt-live-transcribe': O(2.5, 10), 'gpt-4o-transcribe': O(2.5, 10),
  'gpt-4o-mini-tts': O(66, 0),
}
/** Cap accounting only (A10): an unpriced paid model must still count against a daily cap, so assume a frontier-class price. */
export const FALLBACK_PRICE: Price = { in: 5, out: 25, cr: 0.5, cw: 5 }
/** Known price, or undefined (cost then counts as $0 and Usage shows "—"). Fireworks: only the ids in FIREWORKS; others are unpriced. */
let usagePrices: Record<string, UsagePriceOverride> = {}
/** Usage page price overrides (USD per 1M tokens), set from settings; they win over the table and over Model details. */
export const setUsagePrices = (o: Record<string, UsagePriceOverride> | undefined): void => { usagePrices = o ?? {} }
export function priceOf(model: string): Price | undefined {
  const base = tablePrice(model)
  const u = usagePrices[model]
  if (u) return { in: u.in, out: u.out, cr: u.cacheRead !== undefined && u.in > 0 ? u.cacheRead / u.in : base?.cr ?? 1, cw: u.cacheWrite !== undefined && u.in > 0 ? u.cacheWrite / u.in : base?.cw ?? 1 }
  const o = overrideOf(model)
  const l = listedModel(model) // endpoints that publish prices in their model list; undefined when nothing was noted
  const [i, out] = [o?.priceIn ?? l?.priceIn, o?.priceOut ?? l?.priceOut]
  if (i === undefined && out === undefined) return base
  return { in: i ?? base?.in ?? 0, out: out ?? base?.out ?? 0, cr: base?.cr ?? 1, cw: base?.cw ?? 1 }
}
const tablePrice = (model: string): Price | undefined => {
  const { provider, id } = splitModel(model)
  if (provider === 'anthropic' || provider === 'claude-cli') return ANTHROPIC.find(([re]) => re.test(id))?.[1]
  if (provider === 'openai') { const m = openAiModel(id); return m ? O(m.in, m.out, m.cr) : AUX[id] }
  if (provider === 'fireworks') return FIREWORKS[fwShort(id)]
  return undefined
}

/** Short labels and one-word hints for models we know; everything else shows its raw id. */
const KNOWN: [RegExp, string, string?][] = [
  [/^claude-opus/, 'Claude Opus', 'Best'],
  [/^claude-sonnet/, 'Claude Sonnet'],
  [/^claude-haiku/, 'Claude Haiku', 'Fast'],
]
const SKIP = /embed|whisper|tts|audio|realtime|transcribe|dall-e|image|moderation|davinci|babbage|computer-use|search-preview/i
/** Voice, images, embeddings and moderation stay off the chat catalog. */
export const isChatModel = (id: string): boolean => !SKIP.test(id)

/** `id` is the bare provider id; the caller prefixes it. Returns undefined for models that are not chat models. */
export function describeModel(provider: ProviderId, id: string, contextWindow?: number): ModelInfo | undefined {
  if (!isChatModel(id)) return undefined
  if (provider === 'openai') {
    const m = openAiModel(id)
    return m && { id: `openai:${id}`, label: m.label, ...(m.ctx ? { contextWindow: m.ctx } : {}), ...(m.hint ? { hint: m.hint } : {}), group: m.latest ? 'latest' : 'older', price: priceHint(m) }
  }
  const k = KNOWN.find(([re]) => re.test(id))
  const c = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(id)
  const short = provider === 'fireworks' ? fwShort(id) : id
  const fw = provider === 'fireworks' ? FIREWORKS[short] : undefined
  const label = c ? `Claude ${c[1]![0]!.toUpperCase()}${c[1]!.slice(1)} ${c[2]}${c[3] ? '.' + c[3] : ''}` : k?.[1] ?? short
  return { id: `${provider}:${id}`, label, ...(contextWindow ? { contextWindow } : {}), ...(k?.[2] ? { hint: k[2] } : {}), ...(fw ? { price: priceHint(fw) } : {}) }
}

/**
 * Boot-time, idempotent, and only when OpenAI's own list was fetched: an id that list still returns is kept; with no list cached nothing is rewritten.
 * Otherwise an unlisted OpenAI id from a generation whose catalog is complete (gpt-3/4/5, o-series, chatgpt) becomes the
 * OpenAI default; `cheap` slots (reviewer, activity line) holding an old small-model id become the OpenAI background model.
 * Newer unlisted ids (the ChatGPT plan serves models the catalog lacks) and other providers pass through.
 */
const OLD_CHEAP = /^(gpt-5(\.\d)?-(nano|mini)|gpt-4\.1-(nano|mini)|gpt-4o-mini|o\d-mini)/
export function migrateOpenAi(m: string, cheap = false): string {
  const { provider, id } = splitModel(m)
  if (provider !== 'openai') return m
  const list = listedFor('openai')
  if (!list.length || list.some((x) => x.id === `openai:${id}`)) return m // offline at boot, or the provider still lists it: never rewrite by name
  if (cheap && OLD_CHEAP.test(id)) return OPENAI_CHEAP
  return openAiModel(id) || !/^(gpt-[345]|o\d|chatgpt)/.test(id) ? m : OPENAI_DEFAULT
}
