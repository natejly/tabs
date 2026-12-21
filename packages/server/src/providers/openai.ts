import type { ModelInfo } from '@boathouse/protocol'
import type { BetaMessage, ClaudeClient, CompletionRequest, ReviewRequest, TurnRequest } from '../claude.js'
import type { PlanSource } from '../plugins/chatgpt/pay.js'
import { payFor } from '../plugins/chatgpt/pay.js'
import type { Tokens } from '../usage.js'
import { capsOf } from './caps.js'
import { describeModel, OPENAI_MODELS, splitModel } from './models.js'
import { PLAN_POLICY } from '../util.js'
import { cutAtStop, failure, GUARDED, fnTools, parts, postJson, ProviderError, reviewViaWire, requestIdOf, safeJson, sse, streamError, sysText, usageOf, type Caps } from './wire.js'

export const NO_OPENAI_KEY = 'Sign in with ChatGPT in Settings → Models to use OpenAI models'
const BASE = 'https://api.openai.com/v1'
const REVIEW_TIMEOUT_MS = 120_000
const COMPLETE_TIMEOUT_MS = 30_000

export const openaiCaps = (model = ''): Caps => ({
  promptCache: true, toolSearch: false, contextEditing: false, serverWebSearch: true, thinkingSummary: false, strictTools: false, images: capsOf(`openai:${model}`).vision, documents: false,
})

/** Responses API request. Everything Anthropic-only is dropped (see wire.parts / fnTools); web_search maps to the built-in tool. */
export function toResponsesRequest(req: TurnRequest, model: string): Record<string, unknown> {
  const input: unknown[] = []
  const caps = capsOf(`openai:${model}`) // images: the owner can mark a model as unable to read them; imageResults gates screenshots in tool results
  for (const m of req.messages) {
    let pend: unknown[] = []
    const rimg: unknown[] = [] // result images: one user item after the last output, so function_call_outputs stay adjacent
    const flush = () => { if (pend.length) input.push({ role: 'user', content: pend }); pend = [] }
    // Encrypted reasoning from the same model goes back before its calls, so the model does not re-derive its plan each tool round.
    if (m.role === 'assistant' && typeof m.content !== 'string') {
      for (const b of m.content as { type: string; data?: string }[]) {
        if (b.type !== 'redacted_thinking' || !b.data) continue
        try { const r = JSON.parse(b.data) as { m?: string; item?: unknown }; if (r.m === model && r.item) input.push(r.item) } catch { /* not ours (another provider's block) */ }
      }
    }
    const asImage = (i: { mediaType: string; data: string }) => ({ type: 'input_image', image_url: `data:${i.mediaType};base64,${i.data}` })
    for (const p of parts(m, caps.vision, caps.imageResults)) {
      if (m.role === 'user') {
        if (p.k === 'text') pend.push({ type: 'input_text', text: p.text })
        else if (p.k === 'image') pend.push(asImage(p))
        else if (p.k === 'result') { flush(); input.push({ type: 'function_call_output', call_id: p.id, output: p.text }); rimg.push(...p.images.map(asImage)) }
      } else if (p.k === 'text') input.push({ role: 'assistant', content: [{ type: 'output_text', text: p.text }] })
      else if (p.k === 'call') input.push({ type: 'function_call', call_id: p.id, name: p.name, arguments: p.args })
    }
    pend.push(...rimg)
    flush()
  }
  const { fns, server } = fnTools(req.tools)
  const tools = [
    ...fns.map((f) => ({ type: 'function', name: f.name, description: f.description, parameters: f.parameters, strict: false })),
    ...(server.some((s) => s.name === 'web_search' && s.type.startsWith('web_search')) ? [{ type: 'web_search' }] : []),
  ]
  return {
    model, instructions: sysText(req.system), input, store: false, prompt_cache_key: (req.sessionId ?? 'boathouse').slice(-64), // per conversation: one shared key piles every Bot into one cache bucket. Tail kept: thread ids run past 64 chars and end in the unique part
    ...(tools.length ? { tools } : {}),
    ...(req.toolChoice === 'none' && tools.length ? { tool_choice: 'none' } : {}),
    ...(caps.reasoning ? { reasoning: { effort: req.effort }, include: ['reasoning.encrypted_content'] } : {}),
  }
}

/** Responses `response` object -> the BetaMessage the loop expects. One text block per message item (matches streaming `start`). */
export function fromResponse(r: any, model?: string): BetaMessage {
  const content: any[] = []
  let refusal = false
  let searches = 0
  for (const it of r.output ?? []) {
    if (it.type === 'message') {
      const text = (it.content ?? []).map((c: any) => (c.type === 'refusal' ? ((refusal = true), c.refusal) : c.text ?? '')).join('')
      content.push({ type: 'text', text, citations: null })
    } else if (it.type === 'reasoning' && it.encrypted_content && model) {
      content.push({ type: 'redacted_thinking', data: JSON.stringify({ m: model, item: { type: 'reasoning', id: it.id, summary: it.summary ?? [], encrypted_content: it.encrypted_content } }) })
    } else if (it.type === 'function_call') content.push({ type: 'tool_use', id: it.call_id, name: it.name, input: safeJson(it.arguments) })
    else if (it.type === 'web_search_call') {
      searches++
      content.push({ type: 'server_tool_use', id: it.id, name: 'web_search', input: { query: it.action?.query ?? '' } })
    }
  }
  const cached = r.usage?.input_tokens_details?.cached_tokens ?? 0
  const write = r.usage?.input_tokens_details?.cache_write_tokens ?? 0 // GPT-5.6+; input_tokens includes both
  const stop_reason = refusal ? 'refusal' : r.incomplete_details?.reason === 'max_output_tokens' ? 'max_tokens' : content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
  return {
    id: r.id ?? 'resp', type: 'message', role: 'assistant', model: r.model ?? '', content, stop_reason, stop_sequence: null,
    usage: usageOf(Math.max(0, (r.usage?.input_tokens ?? 0) - cached - write), r.usage?.output_tokens ?? 0, cached, searches, write),
  } as unknown as BetaMessage
}

type Blk = { type?: string; content?: Blk[] | string }
const isImg = (b: Blk): boolean => b.type === 'image' || (b.type === 'tool_result' && Array.isArray(b.content) && b.content.some(isImg))
/** Any image anywhere in the request: only used to tell a plan 4xx on a picture from other 4xx. */
const hasImages = (req: TurnRequest): boolean => req.messages.some((m) => typeof m.content !== 'string' && (m.content as Blk[]).some(isImg))

export function createOpenAI(o: { key(): string | undefined; fetch?: typeof fetch; base?: string; plan?: () => PlanSource | undefined }): ClaudeClient {
  const f = o.fetch ?? fetch
  const base = o.base ?? BASE
  const authed = async <T>(req: TurnRequest | ReviewRequest | CompletionRequest, run: (token: string, viaPlan: boolean) => Promise<T>): Promise<T> => {
    const modelId = splitModel(req.model).id
    const paid = await payFor({
      modelId, images: 'messages' in req && hasImages(req), agentId: req.agentId, plan: o.plan?.(), apiKey: () => o.key(), noKey: NO_OPENAI_KEY, run,
    })
    req.paid = { billing: paid.billing, ...(paid.reason ? { reason: paid.reason } : {}), ...(paid.notice ? { notice: paid.notice } : {}) }
    return paid.value
  }
  return {
    async stream(req, h) {
      const modelId = splitModel(req.model).id
      const t0 = Date.now()
      return fromResponse(await authed(req, async (token) => readResponse(await postJson('OpenAI', f, `${base}/responses`, token, { ...toResponsesRequest(req, modelId), stream: true }, req.signal, GUARDED), h, { model: req.model, source: req.source, t0 })), modelId)
    },
    async review(req: ReviewRequest) {
      return reviewViaWire('OpenAI', req, async (structured, user) => {
        const m = fromResponse(await authed(req, async (token, viaPlan) => readResponse(await postJson('OpenAI', f, `${base}/responses`, token, {
          model: splitModel(req.model).id, instructions: req.system, input: [{ role: 'user', content: [{ type: 'input_text', text: user }] }], store: false, stream: true,
          ...(structured ? { text: { format: { type: 'json_schema', name: 'review', schema: req.schema, strict: true } } } : {}),
          ...(capsOf(req.model).reasoning ? { reasoning: { effort: 'low' } } : {}), // yes/no helpers must not run at the model's default effort
        }, AbortSignal.any([AbortSignal.timeout(REVIEW_TIMEOUT_MS), ...(req.signal ? [req.signal] : [])]), viaPlan ? PLAN_POLICY : undefined))))
        req.onUsage?.(tokensFrom(m))
        const text = m.content.find((b) => b.type === 'text')
        if (!text || text.type !== 'text') throw new Error('Reviewer returned no text')
        return text.text
      })
    },
    /** The ChatGPT login is unmeasured: `slow` until real use says otherwise. */
    canComplete: () => 'slow',
    async complete(req: CompletionRequest) {
      const input = req.suffix ? `<before>\n${req.prompt}\n</before>\n<after>\n${req.suffix}\n</after>` : req.prompt
      const m = fromResponse(await authed(req, async (token, viaPlan) => readResponse(await postJson('OpenAI', f, `${base}/responses`, token, {
        model: splitModel(req.model).id, input: [{ role: 'user', content: [{ type: 'input_text', text: input }] }], store: false, stream: true, // the plan endpoint only streams; no tools
        ...(req.system ? { instructions: req.system } : {}),
        max_output_tokens: req.maxTokens,
        ...(capsOf(req.model).reasoning ? { reasoning: { effort: 'low' } } : {}),
      }, AbortSignal.any([AbortSignal.timeout(COMPLETE_TIMEOUT_MS), ...(req.signal ? [req.signal] : [])]), viaPlan ? PLAN_POLICY : undefined))))
      req.onUsage?.(tokensFrom(m))
      const joined = m.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
      const cut = cutAtStop(joined, req.stop) // the Responses API has no stop field
      return { text: cut.text, truncated: !cut.stopped && m.stop_reason === 'max_tokens' }
    },
    // prewarm: no-op on non-Anthropic providers (left undefined)
  }
}

// The plan-paid Responses API streams items via output_item.done and completes with output: [].
export async function readResponse(res: Response, h?: { start(k: 'text'): void; delta(k: 'text', t: string): void }, tag?: { model?: string; source?: string; t0?: number }): Promise<any> {
  const items: any[] = []
  for await (const e of sse(res, undefined, { provider: 'openai', ...tag })) {
    if (e.data === '[DONE]') break
    const d = JSON.parse(e.data)
    if (d.type === 'response.output_item.added' && d.item?.type === 'message') h?.start('text')
    else if (d.type === 'response.output_text.delta' || d.type === 'response.refusal.delta') h?.delta('text', d.delta)
    else if (d.type === 'response.output_item.done') items.push(d.item)
    else if (d.type === 'response.completed' || d.type === 'response.incomplete') return d.response?.output?.length ? d.response : { ...d.response, output: items }
    else if (d.type === 'response.failed') throw new ProviderError('OpenAI', undefined, d.response?.error?.message ?? 'The response failed', { code: d.response?.error?.code, requestId: requestIdOf(res) })
    else if (d.type === 'error') throw streamError('OpenAI', d, res)
  }
  throw new ProviderError('OpenAI', undefined, 'The stream ended before the response finished')
}

const tokensFrom = (m: BetaMessage): Tokens => {
  const u = m.usage as any
  return { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens ?? 0, serverTools: 0 }
}

export async function listOpenAI(key: string, f: typeof fetch = fetch, base = BASE): Promise<ModelInfo[]> {
  const res = await f(`${base}/models`, { headers: { authorization: `Bearer ${key}` } })
  if (!res.ok) throw await failure('OpenAI', res)
  const j = (await res.json()) as { data?: { id: string }[] }
  return (j.data ?? []).flatMap((m) => describeModel('openai', m.id) ?? []).sort((a, b) => OPENAI_MODELS.findIndex((x) => `openai:${x.id}` === a.id) - OPENAI_MODELS.findIndex((x) => `openai:${x.id}` === b.id))
}
