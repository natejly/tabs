import Anthropic from '@anthropic-ai/sdk'
import type { Effort } from '@grokbot/protocol'

export type BetaMessage = Anthropic.Beta.Messages.BetaMessage
export type Msg = Anthropic.Beta.Messages.BetaMessageParam
export type Block = Anthropic.Beta.Messages.BetaContentBlock
export type ToolParam = Anthropic.Beta.Messages.BetaToolUnion
export type SystemBlock = Anthropic.Beta.Messages.BetaTextBlockParam

export interface TurnRequest {
  model: string
  system: SystemBlock[]
  messages: Msg[]
  tools: ToolParam[]
  effort: Effort
  signal?: AbortSignal
}
/** Streaming callbacks. `start` fires once per text/thinking block, `delta` carries its text. */
export interface StreamHandlers {
  start(kind: 'text' | 'thinking'): void
  delta(kind: 'text' | 'thinking', text: string): void
}
export interface ReviewRequest {
  model: string
  system: string
  user: string
  schema: Record<string, unknown>
}

/** Everything the server needs from Claude. Tests inject a fake. */
export interface ClaudeClient {
  stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage>
  /** One-shot structured output; returns the parsed JSON. */
  review(req: ReviewRequest): Promise<unknown>
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01'
const COMPACT_BETA = 'compact-2026-01-12'

export const NO_KEY_MESSAGE = 'No Claude API key: set ANTHROPIC_API_KEY or CLAUDE_KEY in .env'

export function createClaude(apiKey: string | undefined): ClaudeClient {
  if (!apiKey) {
    const fail = () => Promise.reject(new Error(NO_KEY_MESSAGE))
    return { stream: fail, review: fail }
  }
  const client = new Anthropic({ apiKey, maxRetries: 3 })
  // Optional betas: if the API rejects one with a 400 we log once and stop sending it.
  let fallbackOn = true
  let compactOn = true

  async function stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    for (;;) {
      const betas = [...(fallbackOn ? [FALLBACK_BETA] : []), ...(compactOn ? [COMPACT_BETA] : [])]
      try {
        const s = client.beta.messages.stream(
          {
            model: req.model,
            max_tokens: 64000,
            thinking: { type: 'adaptive', display: 'summarized' },
            output_config: { effort: req.effort },
            cache_control: { type: 'ephemeral' },
            system: req.system,
            messages: req.messages,
            tools: req.tools,
            ...(betas.length ? { betas } : {}),
            ...(fallbackOn ? { fallbacks: 'default' as const } : {}),
            ...(compactOn ? { context_management: { edits: [{ type: 'compact_20260112' as const }] } } : {}),
          },
          { signal: req.signal },
        )
        for await (const ev of s) {
          if (ev.type === 'content_block_start') {
            const t = ev.content_block.type
            if (t === 'text' || t === 'thinking') h.start(t)
          } else if (ev.type === 'content_block_delta') {
            if (ev.delta.type === 'text_delta') h.delta('text', ev.delta.text)
            else if (ev.delta.type === 'thinking_delta') h.delta('thinking', ev.delta.thinking)
          }
        }
        return await s.finalMessage()
      } catch (e) {
        if (e instanceof Anthropic.BadRequestError) {
          const m = e.message.toLowerCase()
          if (fallbackOn && /fallback/.test(m)) {
            fallbackOn = false
            console.warn('[claude] server-side fallback beta rejected (400); continuing without it')
            continue
          }
          if (compactOn && /compact|context_management|context management/.test(m)) {
            compactOn = false
            console.warn('[claude] compaction beta rejected (400); continuing without it')
            continue
          }
        }
        throw e
      }
    }
  }

  async function review(req: ReviewRequest): Promise<unknown> {
    const r = await client.messages.create({
      model: req.model,
      max_tokens: 4096,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: req.schema } },
    })
    const text = r.content.find((b) => b.type === 'text')
    if (!text || text.type !== 'text') throw new Error('Reviewer returned no text')
    return JSON.parse(text.text)
  }

  return { stream, review }
}

/** Human-readable message for the transcript `error` entry. */
export function describeApiError(e: unknown): { message: string; code?: string } {
  if (e instanceof Anthropic.APIConnectionTimeoutError) return { message: "The model didn't start responding in time", code: 'timeout' }
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529 || e.status === 503) return { message: 'Model provider is overloaded', code: 'overloaded' }
    if (e.status === 429) return { message: 'Rate limited by the model provider; try again shortly', code: 'rate_limited' }
    if (e.status === 401) return { message: 'The Claude API key was rejected', code: 'auth' }
    return { message: `Model error (${e.status ?? 'network'}): ${e.message}`, code: 'api_error' }
  }
  return { message: e instanceof Error ? e.message : String(e) }
}
