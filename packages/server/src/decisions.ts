import type { Ctx } from './ctx.js'
import { resolveKey } from './providers/keys.js'
import { postJson } from './providers/wire.js'

export const DECISIONS_MODEL = 'gpt-6-luna'
export const hasOpenAIKey = (ctx: Ctx): boolean => !!resolveKey(ctx, 'openai')

export interface Question { name: string; instructions: string }
interface Opts { signal?: AbortSignal; fetch?: typeof fetch; timeoutMs?: number }

/** One input-only OpenAI Decisions call. name -> probability, or null when the model refused that question. Throws on no key, HTTP failure, timeout. */
export async function decide(ctx: Ctx, input: string, questions: Question[], o: Opts = {}): Promise<Record<string, number | null>> {
  const key = resolveKey(ctx, 'openai')?.key
  if (!key) throw new Error('No OpenAI key')
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 3000), ...(o.signal ? [o.signal] : [])])
  // ponytail: spend not metered: usage.record needs a priced model and gpt-6-luna has no price entry.
  const res = await postJson('OpenAI', o.fetch ?? globalThis.fetch, 'https://api.openai.com/v1/decisions', key, {
    model: DECISIONS_MODEL, input, questions: questions.map((q) => ({ type: 'predicate', ...q })),
  }, signal)
  const j = (await res.json()) as { answers?: { type: string; name: string; probability?: number }[] }
  return Object.fromEntries(questions.map((q) => {
    const a = j.answers?.find((x) => x.name === q.name)
    return [q.name, a?.type === 'predicate' && typeof a.probability === 'number' ? a.probability : null]
  }))
}

export async function predicate(ctx: Ctx, input: string, instructions: string, o?: Opts): Promise<number | null> {
  return (await decide(ctx, input, [{ name: 'q', instructions }], o)).q
}
