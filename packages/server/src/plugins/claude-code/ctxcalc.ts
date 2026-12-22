import { capsOf } from '../../providers/caps.js'
import { defaultClaudeId } from '../../providers/modelcatalog.js'
import type { Rec } from './store.js'

type Usage = Record<string, number | undefined>
export type CodeContext = NonNullable<Rec['context']>
export type Part = NonNullable<CodeContext['breakdown']>[number]

/** What the next request carries: input + cache writes + cache reads. Claude Code's own `/context` total is this sum and leaves the message's output out (checked against getContextUsage: 2 + 22340 = 22342 with output_tokens 4); the output is counted once the next request sends it back as input. */
export const usageTokens = (u: Usage | undefined): number => (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0)

/** Share of the context that came from the prompt cache, 0-100, or undefined with nothing in context. */
export const cachedPct = (u: Usage | undefined): number | undefined => {
  const n = usageTokens(u)
  return n > 0 ? Math.round(((u?.cache_read_input_tokens ?? 0) / n) * 100) : undefined
}

/** The model's window: Claude Code's own report for that model (it knows the 1M beta flag), else the shared table in providers/caps.ts (a `[1m]` choice counts). Never another model's window: after /model the old one stays in the result's cumulative modelUsage. */
export function windowFor(model: string | undefined, reported: Record<string, { contextWindow?: number }> | undefined, picked?: string): number {
  const own = model ? reported?.[model]?.contextWindow : undefined
  if (own && own > 0) return own
  const id = model || picked || defaultClaudeId()
  return capsOf(`claude-cli:${id}${/\[1m\]/i.test(picked ?? '') && !/\[1m\]/i.test(id) ? '[1m]' : ''}`).contextWindow
}

export const ctxOf = (tokens: number, max: number, extra?: Partial<CodeContext>): CodeContext => ({ pct: Math.min(100, Math.round((tokens / Math.max(max, 1)) * 100)), tokens, max, ...extra })

/** `getContextUsage()` categories as the popover's rows: what holds tokens, then Claude Code's reserved autocompact buffer and the free space. Deferred tools count nothing until used, so they are left out. */
export function partsOf(cats: { name: string; tokens: number; kind?: string }[] | undefined): Part[] {
  const used = (cats ?? []).filter((c) => c.kind === 'used' && c.tokens > 0).map((c) => ({ label: c.name, tokens: c.tokens }))
  const rest = (cats ?? []).filter((c) => (c.kind === 'buffer' || c.kind === 'free') && c.tokens > 0).map((c): Part => ({ label: c.name, tokens: c.tokens, kind: c.kind as 'buffer' | 'free' }))
  return used.length ? [...used, ...rest] : []
}
