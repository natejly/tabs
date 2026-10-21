import { PROVIDER_IDS, type ModelInfo, type ProviderId } from '@grokbot/protocol'

/** '<provider>:<id>'; a bare id is anthropic's. */
export function splitModel(m: string): { provider: ProviderId; id: string } {
  const i = m.indexOf(':')
  const p = i > 0 ? m.slice(0, i) : ''
  return (PROVIDER_IDS as string[]).includes(p) ? { provider: p as ProviderId, id: m.slice(i + 1) } : { provider: 'anthropic', id: m }
}
/** Read-time migration: bare ids become anthropic:<id>. */
export const normModel = (m: string): string => {
  const s = splitModel(m)
  return `${s.provider}:${s.id}`
}
export const providerOf = (m: string): ProviderId => splitModel(m).provider

/** USD per million tokens; `cr`/`cw` = cache read / write as a fraction of `in`. */
export interface Price { in: number; out: number; cr: number; cw: number }
const A = (i: number, o: number): Price => ({ in: i, out: o, cr: 0.1, cw: 1.25 })
const O = (i: number, o: number, cr = 0.1): Price => ({ in: i, out: o, cr, cw: 1 })
const OPENAI_PRICES: [RegExp, Price][] = [
  [/^gpt-5-nano/, O(0.05, 0.4)],
  [/^gpt-5-mini/, O(0.25, 2)],
  [/^gpt-5/, O(1.25, 10)],
  [/^gpt-4\.1-nano/, O(0.1, 0.4, 0.25)],
  [/^gpt-4\.1-mini/, O(0.4, 1.6, 0.25)],
  [/^gpt-4\.1/, O(2, 8, 0.25)],
  [/^gpt-4o-mini/, O(0.15, 0.6, 0.5)],
  [/^gpt-4o/, O(2.5, 10, 0.5)],
  [/^o4-mini/, O(1.1, 4.4, 0.25)],
  [/^o3/, O(2, 8, 0.25)],
]

/** Known price, or undefined (cost then counts as $0 and Usage shows "—"). Fireworks has no table: always unpriced. */
export function priceOf(model: string): Price | undefined {
  const { provider, id } = splitModel(model)
  if (provider === 'anthropic') return /opus/i.test(id) ? A(4, 20) : /haiku/i.test(id) ? A(0.1, 0.5) : A(2, 10)
  if (provider === 'openai') return OPENAI_PRICES.find(([re]) => re.test(id))?.[1]
  return undefined
}

/** Short labels and one-word hints for models we know; everything else shows its raw id. */
const KNOWN: [RegExp, string, string?][] = [
  [/^claude-opus/, 'Claude Opus', 'Best'],
  [/^claude-sonnet/, 'Claude Sonnet'],
  [/^claude-haiku/, 'Claude Haiku', 'Fast'],
  [/^gpt-5-nano/, 'GPT-5 nano', 'Cheapest'],
  [/^gpt-5-mini/, 'GPT-5 mini', 'Fast'],
  [/^gpt-5/, 'GPT-5', 'Best'],
  [/^gpt-4\.1-nano/, 'GPT-4.1 nano', 'Cheapest'],
  [/^gpt-4\.1-mini/, 'GPT-4.1 mini', 'Fast'],
  [/^gpt-4\.1/, 'GPT-4.1'],
  [/^o3/, 'o3'],
  [/^o4-mini/, 'o4-mini', 'Fast'],
]
const SKIP = /embed|whisper|tts|audio|realtime|transcribe|dall-e|image|moderation|davinci|babbage|computer-use|search-preview/i

/** `id` is the bare provider id; the caller prefixes it. Returns undefined for models that are not chat models. */
export function describeModel(provider: ProviderId, id: string, contextWindow?: number): ModelInfo | undefined {
  if (SKIP.test(id)) return undefined
  if (provider === 'openai' && !/^(gpt-|o\d|chatgpt)/.test(id)) return undefined
  const k = KNOWN.find(([re]) => re.test(id))
  const c = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(id)
  const short = provider === 'fireworks' ? id.replace(/^accounts\/[^/]+\/models\//, '') : id
  const label = c ? `Claude ${c[1]![0]!.toUpperCase()}${c[1]!.slice(1)} ${c[2]}${c[3] ? '.' + c[3] : ''}` : k?.[1] ?? short
  return { id: `${provider}:${id}`, label, ...(contextWindow ? { contextWindow } : {}), ...(k?.[2] ? { hint: k[2] } : {}) }
}
