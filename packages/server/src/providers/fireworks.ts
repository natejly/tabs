import type { ModelInfo } from '@boathouse/protocol'
import type { BetaMessage, ClaudeClient, Completion, CompletionRequest, ReviewRequest, TurnRequest } from '../claude.js'
import { capsOf } from './caps.js'
import { describeModel, isBuiltin, isCliChat, splitModel } from './models.js'
import { customProvider } from './registry.js'
import { failure, GUARDED, fnTools, parts, postJson, ProviderError, reviewViaWire, requestIdOf, safeJson, sse, streamError, sysText, usageOf, type Caps } from './wire.js'

export const NO_FIREWORKS_KEY = 'No Fireworks API key: add one in Settings → Models'
const BASE = 'https://api.fireworks.ai/inference/v1'
const REVIEW_TIMEOUT_MS = 120_000


/** This wire serves local servers and custom endpoints. A bare model id (what toChatRequest gets) is read as a local one; a full `provider:id` keeps its provider. One answer: capsOf. */
const fullId = (model: string): string => { const p = model.slice(0, Math.max(0, model.indexOf(':'))); return p && (isBuiltin(p) || isCliChat(p) || customProvider(p)) ? model : `local:${model}` }
export const fireworksCaps = (model: string): Caps => ({
  promptCache: false, toolSearch: false, contextEditing: false, serverWebSearch: false, thinkingSummary: false, strictTools: false, images: capsOf(fullId(model)).vision, documents: false,
})

/** OpenAI-compatible Chat Completions request (function tools only; same drop list as OpenAI). `resultImages`: images inside tool results (capsOf.imageResults). */
export function toChatRequest(req: TurnRequest, model: string, images = fireworksCaps(model).images, resultImages = images): Record<string, unknown> {
  const messages: any[] = [{ role: 'system', content: sysText(req.system) }]
  for (const m of req.messages) {
    let pend: any[] = []
    const rimg: any[] = [] // result images: one user message after the last tool message, so tool messages stay adjacent
    const flush = () => {
      if (!pend.length) return
      messages.push({ role: 'user', content: pend.every((p) => p.type === 'text') ? pend.map((p) => p.text).join('\n') : pend })
      pend = []
    }
    let text = ''
    const calls: any[] = []
    const endAssistant = () => {
      if (text || calls.length) messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls.splice(0) } : {}) })
      text = ''
    }
    for (const p of parts(m, images, resultImages)) {
      if (m.role === 'user') {
        if (p.k === 'text') pend.push({ type: 'text', text: p.text })
        else if (p.k === 'image') pend.push({ type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.data}` } })
        else if (p.k === 'result') {
          flush()
          messages.push({ role: 'tool', tool_call_id: p.id, content: p.text })
          rimg.push(...p.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.data}` } })))
        }
      } else if (p.k === 'text') text += (text ? '\n' : '') + p.text
      else if (p.k === 'call') calls.push({ id: p.id, type: 'function', function: { name: p.name, arguments: p.args } })
    }
    pend.push(...rimg)
    flush()
    endAssistant()
  }
  const { fns } = fnTools(req.tools) // server tools (web_search / web_fetch / tool_search) have no meaning here
  const tools = fns.map((f) => ({ type: 'function', function: { name: f.name, description: f.description, parameters: f.parameters } }))
  return {
    model, messages,
    ...(tools.length ? { tools } : {}),
    ...(req.toolChoice === 'none' && tools.length ? { tool_choice: 'none' } : {}),
  }
}

const COMPLETE_TIMEOUT_MS = 30_000

/** Non-streamed chat-completions body for a one-shot completion: no tools, no reasoning field. A suffix is folded into the user message in tagged blocks (a native fill-in-the-middle wire is separate). */
export function toCompletionBody(req: CompletionRequest, model: string): Record<string, unknown> {
  const user = req.suffix ? `<before>\n${req.prompt}\n</before>\n<after>\n${req.suffix}\n</after>` : req.prompt
  return {
    model,
    messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: user }],
    max_tokens: req.maxTokens,
    ...(req.stop?.length ? { stop: req.stop } : {}),
    stream: false,
  }
}

/** POSTs a completion body to `${base}/chat/completions` and reads text and usage. Shared by the generic client and the local one. */
export async function completeChat(provider: string, f: typeof fetch, base: string, key: string, req: CompletionRequest): Promise<Completion> {
  const signal = AbortSignal.any([AbortSignal.timeout(COMPLETE_TIMEOUT_MS), ...(req.signal ? [req.signal] : [])])
  const res = await postJson(provider, f, `${base}/chat/completions`, key, toCompletionBody(req, splitModel(req.model).id), signal, { retries: 0, timeoutMs: COMPLETE_TIMEOUT_MS })
  const j = (await res.json()) as any
  const cached = j.usage?.prompt_tokens_details?.cached_tokens ?? 0
  req.onUsage?.({ input: (j.usage?.prompt_tokens ?? 0) - cached, output: j.usage?.completion_tokens ?? 0, cacheRead: cached, cacheWrite: 0, serverTools: 0 })
  const raw = j.choices?.[0]?.message?.content
  const text = typeof raw === 'string' ? raw : ''
  return { text, truncated: j.choices?.[0]?.finish_reason === 'length' }
}

/** Accumulated chat completion (streamed deltas or a full response) -> BetaMessage. */
export function fromChat(c: { id?: string; model?: string; text: string; reasoning?: string; calls: { id: string; name: string; args: string }[]; finish?: string; usage?: any }): BetaMessage {
  const content: any[] = []
  // Reasoning text is display-only: history replay drops thinking blocks (wire.ts), so the empty signature never reaches the API.
  if (c.reasoning) content.push({ type: 'thinking', thinking: c.reasoning, signature: '' })
  if (c.text.trim()) content.push({ type: 'text', text: c.text, citations: null }) // Anthropic rejects whitespace-only text on replay
  for (const t of c.calls) content.push({ type: 'tool_use', id: t.id, name: t.name, input: safeJson(t.args) })
  const cached = c.usage?.prompt_tokens_details?.cached_tokens ?? 0
  const stop_reason = c.finish === 'length' ? 'max_tokens' : c.finish === 'content_filter' ? 'refusal' : c.calls.length ? 'tool_use' : 'end_turn'
  return {
    id: c.id ?? 'chatcmpl', type: 'message', role: 'assistant', model: c.model ?? '', content, stop_reason, stop_sequence: null,
    usage: usageOf((c.usage?.prompt_tokens ?? 0) - cached, c.usage?.completion_tokens ?? 0, cached),
  } as unknown as BetaMessage
}

export function createFireworks(o: { key(model?: string): string | undefined; fetch?: typeof fetch; base?: string | ((model?: string) => string); name?: string }): ClaudeClient {
  const f = o.fetch ?? fetch
  const name = o.name ?? 'Fireworks'
  const base = (model?: string) => (typeof o.base === 'function' ? o.base(model) : o.base ?? BASE).replace(/\/$/, '')
  const key = (model?: string) => o.key(model) ?? (() => { throw new Error(name === 'Fireworks' ? NO_FIREWORKS_KEY : `No ${name} server is running`) })()
  return {
    canComplete: () => 'fast',
    complete: (req) => completeChat(name, f, base(req.model), key(req.model), req),
    async stream(req, h) {
      const caps = capsOf(req.model)
      const body = { ...toChatRequest(req, splitModel(req.model).id, caps.vision, caps.imageResults), stream: true, stream_options: { include_usage: true }, ...(req.effort && caps.reasoning ? { reasoning_effort: req.effort } : {}) } // 'none' is rejected by GLM-5.3; the Local llama.cpp client doesn't take it
      const t0 = Date.now()
      const res = await postJson(name, f, `${base(req.model)}/chat/completions`, key(req.model), body, req.signal, GUARDED)
      const acc = { text: '', reasoning: '', calls: [] as { id: string; name: string; args: string }[], finish: undefined as string | undefined, usage: undefined as any, id: undefined as string | undefined, model: undefined as string | undefined }
      let started = false, thinkStarted = false, done = false
      for await (const e of sse(res, undefined, { provider: name.toLowerCase(), model: req.model, source: req.source, t0 })) {
        if (e.data === '[DONE]') { done = true; break }
        const d = JSON.parse(e.data)
        if (d.error) throw streamError(name, d, res)
        acc.id ??= d.id
        acc.model ??= d.model
        if (d.usage) acc.usage = d.usage
        const ch = d.choices?.[0]
        if (!ch) continue
        if (ch.finish_reason) acc.finish = ch.finish_reason
        const r = ch.delta?.reasoning_content ?? ch.delta?.reasoning
        if (typeof r === 'string' && r) {
          if (!thinkStarted) (thinkStarted = true, h.start('thinking'))
          acc.reasoning += r
          h.delta('thinking', r)
        }
        const t = ch.delta?.content
        if (t) {
          if (!started) (started = true, h.start('text'))
          acc.text += t
          h.delta('text', t)
        }
        for (const tc of ch.delta?.tool_calls ?? []) {
          const slot = (acc.calls[tc.index ?? 0] ??= { id: '', name: '', args: '' })
          if (tc.id) slot.id = tc.id
          if (tc.function?.name) { if (!slot.name) h.tool?.(tc.function.name); slot.name += tc.function.name }
          if (tc.function?.arguments) slot.args += tc.function.arguments
        }
      }
      if (!done && !acc.finish) throw new ProviderError(name, undefined, 'The stream ended before the response finished') // a closed socket is not a finished reply
      acc.calls = acc.calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }))
      return fromChat(acc)
    },
    async review(req: ReviewRequest) {
      return reviewViaWire(name, req, async (structured, user) => {
        const res = await postJson(name, f, `${base(req.model)}/chat/completions`, key(req.model), {
          model: splitModel(req.model).id,
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: user }],
          ...(structured ? { response_format: { type: 'json_schema', json_schema: { name: 'review', schema: req.schema } } } : {}), // a host that rejects it gets text JSON instead
        }, req.signal, { retries: 0, timeoutMs: REVIEW_TIMEOUT_MS }) // non-streamed: headers arrive only when generation is done
        const j = (await res.json()) as any
        const cached = j.usage?.prompt_tokens_details?.cached_tokens ?? 0
        req.onUsage?.({ input: (j.usage?.prompt_tokens ?? 0) - cached, output: j.usage?.completion_tokens ?? 0, cacheRead: cached, cacheWrite: 0, serverTools: 0 })
        const text = j.choices?.[0]?.message?.content
        if (typeof text !== 'string') throw new Error('Reviewer returned no text')
        return text
      })
    },
  }
}

/** Keeps only chat models whose metadata says they support tools. */
export async function listFireworks(key: string, f: typeof fetch = fetch, base = BASE): Promise<ModelInfo[]> {
  const res = await f(`${base}/models?page_size=200`, { headers: { authorization: `Bearer ${key}` } })
  if (!res.ok) throw await failure('Fireworks', res)
  const j = (await res.json()) as { data?: { id: string; context_length?: number; supports_chat?: boolean; supports_tools?: boolean }[] }
  return (j.data ?? [])
    .filter((m) => m.supports_tools === true && m.supports_chat !== false)
    .flatMap((m) => describeModel('fireworks', m.id, m.context_length) ?? [])
    .sort((a, b) => a.label.localeCompare(b.label))
}
