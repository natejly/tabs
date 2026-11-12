import type { Ctx } from './ctx.js'
import { quickRuntime } from './plugins/local/index.js'
import { completionRows, isQuickLocal } from './plugins/local/runtime.js'
export { localQuickReady } from './plugins/local/runtime.js'
import { payFor, PlanStop } from './plugins/chatgpt/pay.js'
import { planFor, postNote, readFlag } from './plugins/chatgpt/session.js'
import { resolveKey } from './providers/keys.js'
import { OPENAI_CHEAP, providerOf, splitModel } from './providers/models.js'
import { readResponse } from './providers/openai.js'
import { postJson } from './providers/wire.js'
import { PLAN_POLICY } from './util.js'
import { offline } from './offline.js'
import type { BillingSource, PayReason } from '@boathouse/protocol'

/** Default id of the OpenAI model quick checks use (the OpenAI low tier). */
export const DECISIONS_MODEL = splitModel(OPENAI_CHEAP).id
export const QUICK_SURE = 0.95

/** 'openai:gpt-5-nano' is the legacy stored id of the same Responses path. */
const isResponsesLuna = (id: string) => id === 'openai:gpt-6-luna' || id === 'openai:gpt-5-nano'

export const hasOpenAIKey = (ctx: Ctx): boolean => !!resolveKey(ctx, 'openai')

/** The OpenAI model for Decisions/Responses quick checks: the owner's reviewerModel when it is an OpenAI one, else the OpenAI low tier (gpt-6-luna). */
export const quickOpenAiModel = (ctx: Ctx): string => splitModel(providerOf(ctx.settings.get().reviewerModel) === 'openai' ? ctx.settings.get().reviewerModel : OPENAI_CHEAP).id

/** Local quick model used when an OpenAI one is chosen but there is no key and no ChatGPT plan. */
export const QUICK_LOCAL_FALLBACK = 'local:qwen3-1.7b'
const isOpenAiQuick = (id: string) => id === 'decisions:gpt-6-luna' || isResponsesLuna(id)
const localRuntimeFor = (ctx: Ctx, id: string) => quickRuntime(ctx, isQuickLocal(id) ? id : QUICK_LOCAL_FALLBACK, !isQuickLocal(id))

/**
 * Who answers quick checks for model `id`: 'decisions' / 'responses' (OpenAI key or ChatGPT plan), 'local' (a chosen local model, or the
 * no-key fallback to local:qwen3-1.7b when its GGUF is already downloaded), or null (nobody can).
 */
export function quickCheckEngine(ctx: Ctx, id = ctx.settings.get().quickChecks.model): 'decisions' | 'responses' | 'local' | null {
  if (isOpenAiQuick(id) && (hasOpenAIKey(ctx) || readFlag(ctx).status === 'connected')) return id === 'decisions:gpt-6-luna' ? 'decisions' : 'responses'
  return (isOpenAiQuick(id) || isQuickLocal(id)) && localRuntimeFor(ctx, id)?.logprobs ? 'local' : null
}
export const quickModelAvailable = (ctx: Ctx, id = ctx.settings.get().quickChecks.model): boolean => quickCheckEngine(ctx, id) !== null

/** The helper runs only when the owner left it on and the chosen model can answer. */
export const quickChecksActive = (ctx: Ctx): boolean => ctx.settings.get().quickChecks.enabled && quickModelAvailable(ctx)

export interface Question { name: string; instructions: string; options?: string[]; descriptions?: Record<string, string> }
interface Opts { signal?: AbortSignal; fetch?: typeof fetch; timeoutMs?: number; agentId?: string; source?: string }
interface UsageLike { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number; input_tokens_details?: { cached_tokens?: number } }
export interface RawA { type?: string; name?: string; probability?: number; option?: string; choice?: string; probabilities?: Record<string, number> | { value: string; probability: number }[] }

export const meter = (ctx: Ctx, model: string, usage: UsageLike | undefined, chars: number, o: Opts, billing?: BillingSource, reason?: PayReason) => {
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0
  const input = usage?.input_tokens ?? usage?.prompt_tokens ?? Math.max(1, Math.ceil(chars / 4))
  const output = usage?.output_tokens ?? usage?.completion_tokens ?? 1
  ctx.usage.record({
    model, agentId: o.agentId, source: o.source ?? 'triage', billing, reason,
    tokens: { input: Math.max(0, input - cached), output, cacheRead: cached, cacheWrite: 0, serverTools: 0 },
  })
}

/** Choice questions go out as `choices: [{value, description}]` (the API rejects `options`). */
const wireQuestion = (q: Question) => q.options
  ? { type: 'choice', name: q.name, instructions: q.instructions, choices: q.options.map((v) => ({ value: v, description: q.descriptions?.[v] ?? v })) }
  : { type: 'predicate', name: q.name, instructions: q.instructions }

async function decisionsCall(ctx: Ctx, input: string, questions: Question[], o: Opts): Promise<RawA[]> {
  const key = resolveKey(ctx, 'openai')?.key
  if (!key || (offline() && !o.fetch)) throw new Error('No OpenAI key') // a sealed server makes no network call; a test's injected fetch still runs
  // /v1/decisions has no plan path, so "ChatGPT plan only" means no call at all while signed in
  const plan = planFor(ctx)
  if (plan?.planOnly() && (await plan.token(false)).token) throw new Error('"Never use my API key while signed in" is on')
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 3000), ...(o.signal ? [o.signal] : [])])
  const body = {
    model: quickOpenAiModel(ctx), input,
    questions: questions.map(wireQuestion),
  }
  const res = await postJson('OpenAI', o.fetch ?? globalThis.fetch, 'https://api.openai.com/v1/decisions', key, body, signal)
  const j = (await res.json()) as { answers?: RawA[]; usage?: UsageLike }
  meter(ctx, `openai:${body.model}`, j.usage, input.length + JSON.stringify(body.questions).length, o, 'api_key')
  return j.answers ?? []
}

/** name -> yes-probability, or null when the model refused that question. Makes no call (all null) when quick checks are off or nobody can answer. One input-only OpenAI Decisions call; when Decisions can't be used (plan only, no key, HTTP failure, timeout) and the caller didn't abort, each question is asked on Responses instead (throws the Decisions error if that fails too). A Responses or local choice skips Decisions. */
export async function decide(ctx: Ctx, input: string, questions: Question[], o: Opts = {}): Promise<Record<string, number | null>> {
  if (!quickChecksActive(ctx)) return Object.fromEntries(questions.map((q) => [q.name, null]))
  if (quickCheckEngine(ctx) !== 'decisions') {
    const rs = await Promise.all(questions.map((q) => choiceOn(ctx, q.instructions, ['yes', 'no'], input, o)))
    return Object.fromEntries(questions.map((q, i) => [q.name, asYes(rs[i]!)]))
  }
  let answers: RawA[]
  try { answers = await decisionsCall(ctx, input, questions, o) } catch (e) {
    if (o.signal?.aborted) throw e
    try {
      const rs = await Promise.all(questions.map((q) => responsesAnswer(ctx, yesNo(q.instructions, input, true), ['yes', 'no'], o)))
      return Object.fromEntries(questions.map((q, i) => [q.name, asYes(rs[i]!)]))
    } catch { throw e }
  }
  return Object.fromEntries(questions.map((q) => {
    const a = answers.find((x) => x.name === q.name)
    return [q.name, a?.type === 'predicate' && typeof a.probability === 'number' ? a.probability : null]
  }))
}

/** Yes-probability of one question, or null (same gate and engine as triage; never throws). */
export const predicate = (ctx: Ctx, input: string, instructions: string, o?: Opts): Promise<number | null> => triage(ctx, instructions, input, o)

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

interface RespItem { content?: { text?: string; logprobs?: { token?: string; logprob?: number; top_logprobs?: { token?: string; logprob?: number }[] }[] }[] }

function responseRows(j: { output?: RespItem[] }): { token: string; logprob: number }[] {
  const rows: { token: string; logprob: number }[] = []
  for (const item of j.output ?? []) for (const c of item.content ?? []) for (const lp of c.logprobs ?? []) {
    if (typeof lp.logprob === 'number') rows.push({ token: String(lp.token ?? ''), logprob: lp.logprob })
    for (const t of lp.top_logprobs ?? []) if (typeof t.logprob === 'number') rows.push({ token: String(t.token ?? ''), logprob: t.logprob })
  }
  return rows
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))

/**
 * Quick check on Responses, model from quickOpenAiModel (plan token first via payFor, then the API key). Throws.
 * Probability: (a) true token probability when logprob rows come back, else (b) the model's self-reported JSON confidence
 * (less calibrated, same QUICK_SURE bar), else (c) null. Retries once without logprobs on HTTP 400.
 */
async function responsesAnswer(ctx: Ctx, prompt: string, labels: string[], o: Opts): Promise<{ option: string; probability: number } | null> {
  const model = quickOpenAiModel(ctx)
  const { value: j, billing, reason } = await payFor({
    modelId: model, images: false, agentId: o.agentId, plan: planFor(ctx), apiKey: () => resolveKey(ctx, 'openai')?.key, noKey: 'No OpenAI key',
    run: async (token, viaPlan) => {
      const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 5000), ...(o.signal ? [o.signal] : [])])
      const body = {
        model, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }], store: false, stream: true, max_output_tokens: 200,
        include: ['message.output_text.logprobs'], top_logprobs: 5,
        text: { format: { type: 'json_schema', name: 'answer', strict: true, schema: {
          type: 'object', additionalProperties: false, required: ['answer', 'confidence'],
          properties: { answer: { type: 'string', enum: labels }, confidence: { type: 'number' } },
        } } },
      }
      const send = (b: object) => postJson('OpenAI', o.fetch ?? globalThis.fetch, 'https://api.openai.com/v1/responses', token, b, signal, viaPlan ? PLAN_POLICY : undefined)
      let res: Response
      try { res = await send(body) } catch (e) {
        if ((e as { status?: number }).status !== 400) throw e
        const { include: _i, top_logprobs: _t, ...plain } = body
        res = await send(plain)
      }
      return (await readResponse(res)) as { usage?: UsageLike; output?: RespItem[] }
    },
  })
  meter(ctx, `openai:${model}`, j.usage, prompt.length, o, billing, reason)
  const hit = bestLabel(responseRows(j), labels)
  if (hit) return hit
  const text = (j.output ?? []).flatMap((i) => i.content ?? []).map((c) => c.text ?? '').join('')
  try {
    const p = JSON.parse(text) as { answer?: unknown; confidence?: unknown }
    const option = labels.find((l) => l === p.answer)
    return option && typeof p.confidence === 'number' ? { option, probability: clamp(p.confidence) } : null
  } catch { return null }
}

async function responsesChoice(ctx: Ctx, prompt: string, labels: string[], o: Opts): Promise<{ option: string; probability: number } | null> {
  try { return await responsesAnswer(ctx, prompt, labels, o) } catch (e) {
    if (e instanceof PlanStop) postNote(ctx, o.agentId, e.message)
    return null
  }
}

/** llama-server `/completion` logprobs. `base` is `http://127.0.0.1:<port>`. */
export async function llamaChoice(base: string, prompt: string, labels: string[], f: typeof fetch, signal?: AbortSignal): Promise<{ option: string; probability: number } | null> {
  return bestLabel(await completionRows(base, prompt, labels.length, f, signal), labels)
}

const JSON_ASK = ' Reply as JSON: {"answer": ..., "confidence": 0..1 probability that your answer is right}.'
const yesNo = (question: string, input: string, json = false) => `${json ? 'Answer yes or no.' + JSON_ASK : 'Answer with the single word yes or no.'}\nQuestion: ${question}\n\n${input}`
const choosePrompt = (question: string, options: string[], input: string, json = false) => `Answer with exactly one of these words: ${options.join(', ')}.${json ? JSON_ASK : ''}\nQuestion: ${question}\n\n${input}`

function asYes(r: { option: string; probability: number } | null): number | null {
  if (!r) return null
  return r.option === 'yes' ? r.probability : 1 - r.probability
}

async function choiceOn(ctx: Ctx, question: string, options: string[], input: string, o: Opts): Promise<{ option: string; probability: number } | null> {
  const chosen = ctx.settings.get().quickChecks.model
  const engine = quickCheckEngine(ctx, chosen)
  if (!engine) return null
  if (engine === 'responses') return responsesChoice(ctx, options.length === 2 && options[0] === 'yes' ? yesNo(question, input, true) : choosePrompt(question, options, input, true), options, o)
  if (engine === 'local') {
    const rt = localRuntimeFor(ctx, chosen)
    if (!rt?.logprobs) return null
    const prompt = options[0] === 'yes' ? yesNo(question, input) : choosePrompt(question, options, input)
    const signal = o.timeoutMs ? AbortSignal.any([AbortSignal.timeout(o.timeoutMs), ...(o.signal ? [o.signal] : [])]) : o.signal
    return bestLabel(await rt.logprobs({ model: isQuickLocal(chosen) ? chosen : QUICK_LOCAL_FALLBACK, prompt, n: Math.max(options.length, 5), signal }), options)
  }
  let answers: RawA[]
  try { answers = await decisionsCall(ctx, input, [{ name: 'q', instructions: question, ...(options[0] === 'yes' ? {} : { options }) }], o) } catch (e) {
    if (o.signal?.aborted) throw e
    return responsesChoice(ctx, options.length === 2 && options[0] === 'yes' ? yesNo(question, input, true) : choosePrompt(question, options, input, true), options, o)
  }
  const a = answers.find((x) => x.name === 'q') ?? answers[0]
  if (options[0] === 'yes') return a?.type === 'predicate' && typeof a.probability === 'number' ? { option: 'yes', probability: a.probability } : null
  return bestChoice(a, options)
}

/** Top option of a choice answer: new shape (`choice` + probabilities array), else the legacy map / `option`. */
export function bestChoice(a: RawA | undefined, options: string[]): { option: string; probability: number } | null {
  if (!a) return null
  const ps = Array.isArray(a.probabilities) ? Object.fromEntries(a.probabilities.map((x) => [x.value, x.probability])) : a.probabilities
  if (ps) {
    let best: { option: string; probability: number } | null = null
    for (const opt of options) {
      const p = ps[opt]
      if (typeof p === 'number' && (!best || p > best.probability)) best = { option: opt, probability: p }
    }
    if (best) return best
  }
  const option = options.find((opt) => opt === (a.choice ?? a.option))
  const p = typeof a.probability === 'number' ? a.probability : undefined
  return option && p !== undefined ? { option, probability: p } : null
}

/** ONE raw /v1/decisions call (not gated on the quickChecks setting). Throws on no key, plan-only, HTTP error or timeout. */
export const decisionsAnswers = (ctx: Ctx, input: string, questions: Question[], o: Opts = {}): Promise<RawA[]> => decisionsCall(ctx, input, questions, o)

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
