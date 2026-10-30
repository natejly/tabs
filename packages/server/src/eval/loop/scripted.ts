import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage, Block, Msg, StreamHandlers, TurnRequest } from '../../claude.js'
import { ProviderError } from '../../providers/wire.js'
import { FakeClaude, text, toolUse } from '../../testutil.js'

/** One tool_use the model made, with its result once the harness answered it. */
export interface CallRec { id: string; name: string; input: Record<string, unknown>; result?: string; isError?: boolean }

/** What a scenario script sees on every model request. Scripts are pure functions of this, so a better harness gets a different trajectory from the same script. */
export interface View {
  req: TurnRequest
  /** Replies delivered so far (a thrown error does not count). */
  round: number
  /** Stream calls so far including this one (a retry is a new attempt). */
  attempt: number
  messages: Msg[]
  calls: CallRec[]
  /** Text blocks the harness or owner added after the first user message (nudges, steers). Tool results are not here. */
  followUps: string[]
  /** Rough prompt size, chars / 4, of the messages only. */
  estTokens: number
  /** A follow-up text (nudge or steer, not a tool result) matches. */
  saw(re: RegExp): boolean
  /** A follow-up text or a tool result matches. */
  sawAny(re: RegExp): boolean
  called(name: string): CallRec[]
  /** A tool_use block with an id unique to this reply. */
  use(name: string, input?: Record<string, unknown>, i?: number): Block
}

export type Stop = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'pause_turn'
export interface Reply { content: Block[]; stop?: Stop; usage?: { input?: number; output?: number } }
/** A thrown error; `partial` text is streamed to the caller first (a mid-stream failure). */
export interface Fail { error: unknown; partial?: string; /** Stay mid-stream after the partial text until the request is aborted (the owner interrupts), then throw `error`. */ hang?: boolean }
export type Step = Block[] | Reply | Fail
export type Script = (v: View) => Step | Promise<Step>

const textOf = (c: Msg['content']): string[] => (typeof c === 'string' ? [c] : (c as { type: string; text?: string }[]).flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])))
const resultText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: { text?: string }) => b.text ?? '').join('') : '')

export function viewOf(req: TurnRequest, round: number, attempt: number): View {
  const calls: CallRec[] = []
  const followUps: string[] = []
  const resultTexts: string[] = []
  req.messages.forEach((m, i) => {
    if (typeof m.content === 'string') { if (m.role === 'user' && i > 0) followUps.push(m.content); return }
    for (const b of m.content as { type: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean; text?: string }[]) {
      if (b.type === 'tool_use') calls.push({ id: b.id!, name: b.name!, input: (b.input ?? {}) as Record<string, unknown> })
      else if (b.type === 'tool_result') {
        const c = calls.find((x) => x.id === b.tool_use_id)
        const t = resultText(b.content)
        if (c) { c.result = t; c.isError = !!b.is_error }
        resultTexts.push(t)
      } else if (b.type === 'text' && m.role === 'user' && i > 0 && b.text) followUps.push(b.text)
    }
  })
  const all = [...followUps, ...resultTexts]
  return {
    req, round, attempt, messages: req.messages, calls, followUps,
    estTokens: Math.ceil(JSON.stringify(req.messages).length / 4),
    saw: (re) => followUps.some((t) => re.test(t)),
    sawAny: (re) => all.some((t) => re.test(t)),
    called: (name) => calls.filter((c) => c.name === name),
    use: (name, input = {}, i = 0) => toolUse(`tu_${round}_${i}`, name, input),
  }
}

/** Typed provider failures the real clients throw. */
export const errors = {
  overloaded: () => Anthropic.APIError.generate(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', new Headers()),
  rateLimited: (retryAfterSec = 1) => Anthropic.APIError.generate(429, { type: 'error', error: { type: 'rate_limit_error', message: 'rate limited' } }, 'rate limited', new Headers({ 'retry-after': String(retryAfterSec) })),
  /** OpenAI-style stall: a plain Error from the idle watchdog in providers/wire.ts. */
  stall: () => new Error('stream stalled: no data for 90s'),
  unauthorized: () => Anthropic.APIError.generate(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers()),
  /** ChatGPT-subscription style: 429 with a usage-limit code; plan fallback (pay.ts) owns it, the retry layer must not. */
  usageLimit: () => new ProviderError('openai', 429, 'You have hit your ChatGPT usage limit', { code: 'usage_limit_reached', resetsInSeconds: 3600 }),
  contextLength: () => new ProviderError('openai', 400, "This model's maximum context length is exceeded", { code: 'context_length_exceeded' }),
}

const STOP: Record<string, Stop> = { tool_use: 'tool_use' }
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => (clearTimeout(t), ok()), { once: true }) })

/**
 * A reactive scripted model. Extends FakeClaude (calls[] and review() are inherited) but ignores its positional script:
 * every request runs `script(view)`, which may return content, a stop reason and usage, or throw a typed error.
 */
export class ScriptedModel extends FakeClaude {
  attempts = 0
  replies = 0
  errorsThrown = 0
  /** tool_use blocks the model requested across all replies (including a cut-off one the loop dropped). */
  toolUses = 0
  constructor(public readonly reactive: Script) { super([]) }

  async stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    this.attempts++
    this.calls.push(req)
    if (req.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    const step = await this.reactive(viewOf(req, this.replies, this.attempts))
    if ('error' in (step as object) && !Array.isArray(step)) {
      const f = step as Fail
      if (f.partial) (h.start('text'), h.delta('text', f.partial))
      if (f.hang) await sleep(60_000, req.signal)
      this.errorsThrown++
      throw f.error
    }
    const r: Reply = Array.isArray(step) ? { content: step } : (step as Reply)
    for (const b of r.content) {
      if (b.type === 'text') (h.start('text'), h.delta('text', b.text))
      else if (b.type === 'tool_use') h.tool?.(b.name)
    }
    this.replies++
    this.toolUses += r.content.filter((b) => b.type === 'tool_use').length
    const stop_reason = r.stop ?? (r.content.some((b) => b.type === 'tool_use') ? STOP.tool_use : 'end_turn')
    const input = r.usage?.input ?? Math.ceil(JSON.stringify(req.messages).length / 4)
    const output = r.usage?.output ?? Math.ceil(JSON.stringify(r.content).length / 4)
    return { id: `msg_${this.replies}`, type: 'message', role: 'assistant', model: req.model, content: r.content, stop_reason, usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as unknown as BetaMessage
  }
}

export { sleep, text, toolUse, textOf }
