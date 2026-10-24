import type { Ctx } from './ctx.js'
import { LlamaServer, llamaInfo } from './plugins/retrieval/llama.js'
import { resolveKey } from './providers/keys.js'
import { postJson } from './providers/wire.js'

export const DECISIONS_MODEL = 'gpt-6-luna'
export const QUICK_SURE = 0.95
/**
 * llama.cpp build that can serve Qwen3 1.7B and Gemma 3 1B with logprobs.
 * ponytail: nothing shipping qualifies; lower this when `llama-server --version` loads those GGUFs.
 */
export const LLAMA_QUICK_MIN = 1_000_000
const LOCAL_GGUF: Record<string, string> = {
  'local:qwen3-1.7b': 'ggml-org/Qwen3-1.7B-GGUF:Q8_0',
  'local:gemma-3-1b': 'ggml-org/gemma-3-1b-it-GGUF:Q8_0',
}

export const hasOpenAIKey = (ctx: Ctx): boolean => !!resolveKey(ctx, 'openai')
export const localQuickReady = (version: string | undefined): boolean => Number(version || 0) >= LLAMA_QUICK_MIN

export function quickModelAvailable(ctx: Ctx, id = ctx.settings.get().quickChecks.model): boolean {
  if (id === 'decisions:gpt-6-luna' || id === 'openai:gpt-5-nano') return hasOpenAIKey(ctx)
  if (id in LOCAL_GGUF) return localQuickReady(llamaInfo()?.version)
  return false
}

/** The helper runs only when the owner left it on and the chosen model can answer. */
export const quickChecksActive = (ctx: Ctx): boolean => ctx.settings.get().quickChecks.enabled && quickModelAvailable(ctx)

export interface Question { name: string; instructions: string; options?: string[] }
interface Opts { signal?: AbortSignal; fetch?: typeof fetch; timeoutMs?: number; agentId?: string; source?: string }
interface UsageLike { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number; input_tokens_details?: { cached_tokens?: number } }
interface RawA { type?: string; name?: string; probability?: number; option?: string; probabilities?: Record<string, number> }

const meter = (ctx: Ctx, model: string, usage: UsageLike | undefined, chars: number, o: Opts) => {
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0
  const input = usage?.input_tokens ?? usage?.prompt_tokens ?? Math.max(1, Math.ceil(chars / 4))
  const output = usage?.output_tokens ?? usage?.completion_tokens ?? 1
  ctx.usage.record({
    model, agentId: o.agentId, source: o.source ?? 'triage',
    tokens: { input: Math.max(0, input - cached), output, cacheRead: cached, cacheWrite: 0, serverTools: 0 },
  })
}

async function decisionsCall(ctx: Ctx, input: string, questions: Question[], o: Opts): Promise<RawA[]> {
  const key = resolveKey(ctx, 'openai')?.key
  if (!key) throw new Error('No OpenAI key')
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 3000), ...(o.signal ? [o.signal] : [])])
  const body = {
    model: DECISIONS_MODEL, input,
    questions: questions.map((q) => (q.options ? { type: 'choice', name: q.name, instructions: q.instructions, options: q.options } : { type: 'predicate', name: q.name, instructions: q.instructions })),
  }
  const res = await postJson('OpenAI', o.fetch ?? globalThis.fetch, 'https://api.openai.com/v1/decisions', key, body, signal)
  const j = (await res.json()) as { answers?: RawA[]; usage?: UsageLike }
  meter(ctx, `openai:${DECISIONS_MODEL}`, j.usage, input.length + JSON.stringify(body.questions).length, o)
  return j.answers ?? []
}

/** One input-only OpenAI Decisions call. name -> probability, or null when the model refused that question. Throws on no key, HTTP failure, timeout. */
export async function decide(ctx: Ctx, input: string, questions: Question[], o: Opts = {}): Promise<Record<string, number | null>> {
  const answers = await decisionsCall(ctx, input, questions, o)
  return Object.fromEntries(questions.map((q) => {
    const a = answers.find((x) => x.name === q.name)
    return [q.name, a?.type === 'predicate' && typeof a.probability === 'number' ? a.probability : null]
  }))
}

export async function predicate(ctx: Ctx, input: string, instructions: string, o?: Opts): Promise<number | null> {
  return (await decide(ctx, input, [{ name: 'q', instructions }], o)).q
}

const normTok = (t: string) => t.trim().toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')

/** Softmax over the labels that showed up. A missing alternative uses that token's own probability, not 1. */
export function bestLabel(rows: { token: string; logprob: number }[], labels: string[]): { option: string; probability: number } | null {
  const want = labels.map((l) => l.toLowerCase())
  const score = new Map<string, number>()
  for (const r of rows) {
    const t = normTok(r.token)
    const hit = want.find((w) => t === w)
    if (!hit || !Number.isFinite(r.logprob)) continue
    const prev = score.get(hit)
    if (prev === undefined || r.logprob > prev) score.set(hit, r.logprob)
  }
  if (!score.size) return null
  let best = '', bestLp = -Infinity
  for (const [k, v] of score) if (v > bestLp) { bestLp = v; best = k }
  const option = labels[want.indexOf(best)]!
  if (score.size < labels.length) return { option, probability: Math.min(1, Math.exp(bestLp)) }
  const max = Math.max(...score.values())
  const sum = [...score.values()].reduce((a, v) => a + Math.exp(v - max), 0)
  return { option, probability: Math.exp(bestLp - max) / sum }
}

function responseRows(j: { output?: { content?: { logprobs?: { token?: string; logprob?: number; top_logprobs?: { token?: string; logprob?: number }[] }[] }[] }[] }): { token: string; logprob: number }[] {
  const rows: { token: string; logprob: number }[] = []
  for (const item of j.output ?? []) for (const c of item.content ?? []) for (const lp of c.logprobs ?? []) {
    if (typeof lp.logprob === 'number') rows.push({ token: String(lp.token ?? ''), logprob: lp.logprob })
    for (const t of lp.top_logprobs ?? []) if (typeof t.logprob === 'number') rows.push({ token: String(t.token ?? ''), logprob: t.logprob })
  }
  return rows
}

async function responsesChoice(ctx: Ctx, prompt: string, labels: string[], o: Opts): Promise<{ option: string; probability: number } | null> {
  const key = resolveKey(ctx, 'openai')?.key
  if (!key) return null
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 3000), ...(o.signal ? [o.signal] : [])])
  const res = await postJson('OpenAI', o.fetch ?? globalThis.fetch, 'https://api.openai.com/v1/responses', key, {
    model: 'gpt-5-nano', input: prompt, store: false, max_output_tokens: 32, include: ['message.output_text.logprobs'],
  }, signal)
  const j = (await res.json()) as { usage?: UsageLike; output?: { content?: { logprobs?: { token?: string; logprob?: number; top_logprobs?: { token?: string; logprob?: number }[] }[] }[] }[] }
  meter(ctx, 'openai:gpt-5-nano', j.usage, prompt.length, o)
  return bestLabel(responseRows(j), labels)
}

function llamaRows(j: { completion_probabilities?: { probs?: { tok_str?: string; token?: string; logprob?: number; prob?: number }[] }[] }): { token: string; logprob: number }[] {
  return (j.completion_probabilities?.[0]?.probs ?? []).flatMap((p) => {
    const token = String(p.tok_str ?? p.token ?? '')
    if (typeof p.logprob === 'number') return [{ token, logprob: p.logprob }]
    if (typeof p.prob === 'number' && p.prob > 0) return [{ token, logprob: Math.log(p.prob) }]
    return []
  })
}

/** llama-server `/completion` logprobs. `base` is `http://127.0.0.1:<port>`. */
export async function llamaChoice(base: string, prompt: string, labels: string[], f: typeof fetch, signal?: AbortSignal): Promise<{ option: string; probability: number } | null> {
  const res = await f(`${base}/completion`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal,
    body: JSON.stringify({ prompt, n_predict: 1, temperature: 0, n_probs: Math.max(labels.length, 5), cache_prompt: false }),
  })
  if (!res.ok) throw new Error(`llama-server ${res.status}`)
  return bestLabel(llamaRows((await res.json()) as { completion_probabilities?: { probs?: { tok_str?: string; token?: string; logprob?: number; prob?: number }[] }[] }), labels)
}

const locals = new Map<string, LlamaServer>()
const localServer = (id: string) => {
  let s = locals.get(id)
  if (!s) { s = new LlamaServer(() => ['-hf', LOCAL_GGUF[id]!, '-c', '2048']); locals.set(id, s) }
  return s
}

const yesNo = (question: string, input: string) => `Answer with the single word yes or no.\nQuestion: ${question}\n\n${input}`
const choosePrompt = (question: string, options: string[], input: string) => `Answer with exactly one of these words: ${options.join(', ')}.\nQuestion: ${question}\n\n${input}`

function asYes(r: { option: string; probability: number } | null): number | null {
  if (!r) return null
  return r.option === 'yes' ? r.probability : 1 - r.probability
}

async function choiceOn(ctx: Ctx, question: string, options: string[], input: string, o: Opts): Promise<{ option: string; probability: number } | null> {
  const model = ctx.settings.get().quickChecks.model
  if (model === 'openai:gpt-5-nano') return responsesChoice(ctx, options.length === 2 && options[0] === 'yes' ? yesNo(question, input) : choosePrompt(question, options, input), options, o)
  if (model in LOCAL_GGUF) {
    if (!localQuickReady(llamaInfo()?.version)) return null
    const { port } = await localServer(model).ensure()
    return llamaChoice(`http://127.0.0.1:${port}`, options[0] === 'yes' ? yesNo(question, input) : choosePrompt(question, options, input), options, o.fetch ?? globalThis.fetch, o.signal)
  }
  const answers = await decisionsCall(ctx, input, [{ name: 'q', instructions: question, ...(options[0] === 'yes' ? {} : { options }) }], o)
  const a = answers.find((x) => x.name === 'q') ?? answers[0]
  if (options[0] === 'yes') return a?.type === 'predicate' && typeof a.probability === 'number' ? { option: 'yes', probability: a.probability } : null
  if (a?.probabilities) {
    let best: { option: string; probability: number } | null = null
    for (const opt of options) {
      const p = a.probabilities[opt]
      if (typeof p === 'number' && (!best || p > best.probability)) best = { option: opt, probability: p }
    }
    return best
  }
  const option = options.find((opt) => opt === a?.option)
  return option && typeof a?.probability === 'number' ? { option, probability: a.probability } : null
}

/** Yes-probability of `question` about `input`, or null when quick checks are off, the model can't run, or it refused. */
export async function triage(ctx: Ctx, question: string, input: string, o: Opts = {}): Promise<number | null> {
  if (!quickChecksActive(ctx)) return null
  try {
    const r = await choiceOn(ctx, question, ['yes', 'no'], input, o)
    return asYes(r)
  } catch { return null }
}

/** Best option and its probability, or null (off, incapable, low information, or error). */
export async function triageChoice(ctx: Ctx, question: string, options: string[], input: string, o: Opts = {}): Promise<{ option: string; probability: number } | null> {
  if (!quickChecksActive(ctx) || !options.length) return null
  try { return await choiceOn(ctx, question, options, input, o) } catch { return null }
}
