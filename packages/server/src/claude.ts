import { homedir } from 'node:os'
import { log } from './log.js';
import { redact } from './redact.js'
import { HttpError } from './util.js'
import Anthropic from '@anthropic-ai/sdk'
import { NEEDS_UNATTENDED_MODEL, REVIEWER_MODEL, type BillingSource, type Effort, type Initiator, type PayReason, type Settings } from '@boathouse/protocol'
import { PlanImageRejected, PlanStop } from './plugins/chatgpt/pay.js'
import { capsOf } from './providers/caps.js'
import { normModel } from './providers/models.js'
import { ProviderError, StreamStall, TtftTimeout } from './providers/wire.js'
import { estimateUsd, tokensOf, type Tokens, type Usage } from './usage.js'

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
  /** For usage + budget accounting (H1). Omitted = unattributed. */
  agentId?: string
  /** Chat (session) the call belongs to, for the usage ledger. */
  sessionId?: string
  source?: Initiator | 'prewarm' | 'triage' | 'meetings'
  /** Subagent model call (loop log only). */
  child?: boolean
  /** L6: `none` on the last allowed round so the model must answer in text. */
  toolChoice?: 'none'
  /** L8: thinking display (default summarized). */
  thinkingDisplay?: 'summarized' | 'omitted'
  /** Context editing defaults on. Compaction is sent only when true: a plugin that folds history passes false, and true only as an emergency. */
  contextEditing?: boolean
  compaction?: boolean
  /** Context-editing thresholds (default `CLEAR_TOOL_USES`). */
  clear?: { trigger: number; keep: number; atLeast: number }
  /** Tool names whose partial input JSON is forwarded to `StreamHandlers.toolInput`. */
  streamTools?: string[]
  /** Set by the provider client: which connection paid, and a chat notice if it switched. */
  paid?: { billing: BillingSource; reason?: PayReason; notice?: string }
  /** Set by withGuards when the fallback model answered instead of `model`: what the call really ran on, for cost. */
  answeredBy?: string
}
/** Streaming callbacks. `start` fires once per text/thinking block, `delta` carries its text. */
export interface StreamHandlers {
  start(kind: 'text' | 'thinking'): void
  delta(kind: 'text' | 'thinking', text: string): void
  /** A piece of a streamed tool's input JSON (only for `TurnRequest.streamTools`). */
  toolInput?(id: string, name: string, delta: string): void
  /** A tool_use block has started (its input is still streaming). */
  tool?(name: string): void
  /** Token usage known so far (message_start, then message_delta), so a failed or stopped call can still be billed. */
  usage?(t: Tokens): void
  /** A silent stall is about to be retried. */
  retrying?(): void
}
export interface ReviewRequest {
  model: string
  system: string
  user: string
  schema: Record<string, unknown>
  agentId?: string
  sessionId?: string
  /** Usage ledger source (default 'reviewer'). */
  source?: string
  /** Aborts the call (Stop all); combined with the review timeout. */
  signal?: AbortSignal
  /** Set by the budget wrapper; the real client reports the call's token usage through it. */
  onUsage?: (t: Tokens) => void
  /** Set by the provider client: which connection paid, and a chat notice if it switched. */
  paid?: { billing: BillingSource; reason?: PayReason; notice?: string }
}

/** A one-shot, small, non-streamed text completion (no tools, no history). */
export interface CompletionRequest {
  model: string
  /** The text to continue, already framed by the caller. */
  prompt: string
  /** Text after the insertion point, for clients that can use it. */
  suffix?: string
  system?: string
  /** Required: a completion is always small. */
  maxTokens: number
  stop?: string[]
  signal?: AbortSignal
  /** Required: the usage ledger source. */
  source: string
  agentId?: string
  /** Set by the budget wrapper; the real client reports the call's token usage through it. */
  onUsage?: (t: Tokens) => void
  /** Set by the provider client: which connection paid, and a chat notice if it switched. */
  paid?: { billing: BillingSource; reason?: PayReason; notice?: string }
}
export interface Completion {
  text: string
  /** True when the reply hit `maxTokens`. */
  truncated: boolean
}

/** Everything the server needs from Claude. Tests inject a fake. */
export interface ClaudeClient {
  /** One-shot short completion. Optional so fakes and clients that cannot do it omit it. */
  complete?(req: CompletionRequest): Promise<Completion>
  /** How quickly `complete` answers on this model: `no` when it cannot. A pure lookup, never guarded. */
  canComplete?(model: string): 'fast' | 'slow' | 'no'
  stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage>
  /** One-shot structured output; returns the parsed JSON. */
  review(req: ReviewRequest): Promise<unknown>
  /** P8: cache pre-warm, one request with max_tokens 0 over the Bot's real prefix. Optional so fakes can omit it. */
  prewarm?(req: TurnRequest): Promise<BetaMessage>
  /** False when this client would refuse a turn of this source on this model. Optional so fakes can omit it. */
  runsUnattended?(model: string, source: string): boolean
  /** True when `review` on this model takes longer than a prompt's wait allows (a CLI process per call). Auto mode asks instead of waiting on it. Optional: absent reads as not slow. */
  slowReview?(model: string): boolean
  /** When a background turn on this model could run again (ms), or 0 when it can run now: the Claude plan ran out and named its reset. */
  limitedUntil?(model: string, source: string): number
  /** Stop only the model step now in flight for this chat, keeping its session and history, so the loop can deliver an owner steer next. False when nothing is in flight or the client cannot. Optional. */
  interrupt?(agentId: string, sessionId: string): boolean
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01'
const COMPACT_BETA = 'compact-2026-01-12'
const CONTEXT_EDIT_BETA = 'context-management-2025-06-27'
/** L4 context editing: clear old tool results once the prompt passes 120k tokens, keep the last 6, clear at least 20k. */
export const CLEAR_TOOL_USES = {
  type: 'clear_tool_uses_20250919' as const,
  trigger: { type: 'input_tokens' as const, value: 120_000 },
  keep: { type: 'tool_uses' as const, value: 6 },
  clear_at_least: { type: 'input_tokens' as const, value: 20_000 },
  exclude_tools: ['todo_write'],
}

const clearEdit = (c?: TurnRequest['clear']) =>
  c ? { ...CLEAR_TOOL_USES, trigger: { type: 'input_tokens' as const, value: c.trigger }, keep: { type: 'tool_uses' as const, value: c.keep }, clear_at_least: { type: 'input_tokens' as const, value: c.atLeast } } : CLEAR_TOOL_USES

/** The API refused `strict` (e.g. a strict-tool limit): send plain tools, our own input validation still runs. */
export function withoutStrict(tools: ToolParam[]): ToolParam[] {
  return tools.map((t) => {
    if (!('strict' in t)) return t
    const { strict: _s, ...rest } = t as ToolParam & { strict?: boolean }
    return rest as ToolParam
  })
}

/** Tool search off (rejected by the API or disabled): drop the search tool and un-defer everything. */
export function withoutToolSearch(tools: ToolParam[]): ToolParam[] {
  return tools
    .filter((t) => !String((t as { type?: string }).type ?? '').startsWith('tool_search_tool'))
    .map((t) => {
      if (!('defer_loading' in t)) return t
      const { defer_loading: _d, ...rest } = t as ToolParam & { defer_loading?: boolean }
      return rest as ToolParam
    })
}

/** History for Anthropic: drops thinking without a signature, server_tool_use without a result and empty or whitespace-only text (all come from other providers). */
export function forAnthropic(msgs: Msg[]): Msg[] {
  return msgs.flatMap((m) => {
    if (typeof m.content === 'string') return [m]
    const bs = m.content as unknown as { type: string; id?: string; signature?: string; tool_use_id?: string; text?: string }[]
    const keep = bs.filter((b) =>
      b.type === 'thinking' ? !!b.signature : b.type === 'redacted_thinking' ? true : b.type === 'text' ? !!b.text?.trim() : b.type === 'server_tool_use' ? bs.some((r) => r.tool_use_id === b.id) : true)
    return keep.length ? [{ ...m, content: keep } as unknown as Msg] : []
  })
}

/** Thinking blocks removed from a history, for the retry after a 400 says the history changed under them. */
export function withoutThinking(msgs: Msg[]): Msg[] {
  return forAnthropic(msgs.map((m) => (typeof m.content === 'string' ? m : { ...m, content: (m.content as { type: string }[]).filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking') } as unknown as Msg)))
}

export const NO_KEY_MESSAGE = 'No Claude API key: add one in Settings → Models, or set ANTHROPIC_API_KEY in .env'
/** Owner-fixable setup problem (missing key): describeApiError shows the real text with code `config`. */
/** A 400 that blames strict tool use. A bare `tools.N` (some other tool schema problem) must not switch strict off for every tool. */
export const STRICT_REJECTED = /strict|additionalproperties|optional parameters|grammar compilation/
export class ConfigError extends Error {}
/** A subscription-only model (Claude plan) was asked to run background work. The UI keys off this code, not the words; it offers the API-key models to use instead. */
export class NeedsUnattendedModel extends ConfigError { readonly code = NEEDS_UNATTENDED_MODEL }
/** Spend cap reached: describeApiError shows the real text with code `budget`. */
export class BudgetError extends Error {}
/** Tabs is stopped: describeApiError shows the real text with code `halted`. */
export class HaltedError extends Error {}

/** No stream event for this long = a dead connection; abort so the transient retry / error path runs. */
export const stallMs = (): number => Number(process.env.BOATHOUSE_STREAM_STALL_MS) || 90_000
const REVIEW_TIMEOUT_MS = 120_000
/** Retry policy timing for `withGuards`. Fields so tests and the loop eval can shrink them; production never touches them. `retryMs` is the first backoff step (500ms·2^n, cap 16 steps), `scale` shrinks a provider's Retry-After. */
export const guardTiming = { retryMs: 500, scale: 1 }
export const MAX_RETRIES = 4
const MAX_RETRY_AFTER_MS = 30_000

export function createClaude(apiKey: string | undefined): ClaudeClient {
  if (!apiKey) {
    const fail = () => Promise.reject(new ConfigError(NO_KEY_MESSAGE))
    return { stream: fail, review: fail, prewarm: fail }
  }
  const client = new Anthropic({ apiKey, maxRetries: 0 }) // withGuards owns retries: SDK x guard was ~20 requests per overloaded turn
  // Optional betas: if the API rejects one with a 400 we log once and stop sending it.
  let fallbackOn = true
  let compactOn = true
  let contextEditOn = true
  let searchOn = true
  let strictOn = true
  // Sessions whose history was edited after a thinking block was signed (image pruning etc.): the API 400s on replay, so their thinking stays out from then on.
  const noThinking = new Set<string>()
  const msgsFor = (req: TurnRequest, strip: boolean) => (strip || (req.sessionId && noThinking.has(req.sessionId)) ? withoutThinking(req.messages) : forAnthropic(req.messages))
  const toolsFor = (tools: ToolParam[]) => {
    const t = searchOn ? tools : withoutToolSearch(tools)
    return strictOn ? t : withoutStrict(t)
  }

  async function stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    let strip = false
    for (;;) {
      const useEdit = contextEditOn && req.contextEditing !== false
      const useCompact = compactOn && req.compaction === true
      const betas = [...(fallbackOn ? [FALLBACK_BETA] : []), ...(useEdit ? [CONTEXT_EDIT_BETA] : []), ...(useCompact ? [COMPACT_BETA] : [])]
      const edits = [...(useEdit ? [clearEdit(req.clear)] : []), ...(useCompact ? [{ type: 'compact_20260112' as const }] : [])]
      const ac = new AbortController()
      const onAbort = () => ac.abort()
      if (req.signal?.aborted) ac.abort(); else req.signal?.addEventListener('abort', onAbort, { once: true })
      let stalled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; ac.abort() }, stallMs()) }
      try {
        arm()
        const s = client.beta.messages.stream(
          {
            model: req.model,
            max_tokens: 64000,
            thinking: { type: 'adaptive', display: req.thinkingDisplay ?? 'summarized' },
            output_config: { effort: req.effort },
            cache_control: { type: 'ephemeral' },
            system: req.system,
            messages: msgsFor(req, strip),
            tools: toolsFor(req.tools),
            ...(req.toolChoice === 'none' ? { tool_choice: { type: 'none' as const } } : {}),
            ...(betas.length ? { betas } : {}),
            ...(fallbackOn ? { fallbacks: 'default' as const } : {}),
            ...(edits.length ? { context_management: { edits } } : {}),
          },
          { signal: ac.signal },
        )
        const uses = new Map<number, { id: string; name: string }>()
        let seenUsage: Tokens | undefined
        for await (const ev of s) {
          arm()
          if (ev.type === 'message_start') { seenUsage = tokensOf(ev.message); h.usage?.(seenUsage) }
          else if (ev.type === 'message_delta' && seenUsage) { seenUsage = { ...seenUsage, output: ev.usage.output_tokens ?? seenUsage.output }; h.usage?.(seenUsage) }
          if (ev.type === 'content_block_start') {
            const t = ev.content_block.type
            if (ev.content_block.type === 'tool_use') h.tool?.(ev.content_block.name)
            if (ev.content_block.type === 'tool_use' && req.streamTools?.includes(ev.content_block.name)) uses.set(ev.index, { id: ev.content_block.id, name: ev.content_block.name })
            if (t === 'text' || t === 'thinking') h.start(t)
            else if (t === 'redacted_thinking') h.start('thinking') // no readable text: the UI keeps a bare "Thinking…"
          } else if (ev.type === 'content_block_delta') {
            if (ev.delta.type === 'text_delta') h.delta('text', ev.delta.text)
            else if (ev.delta.type === 'thinking_delta') h.delta('thinking', ev.delta.thinking)
            else if (ev.delta.type === 'input_json_delta') { const u = uses.get(ev.index); if (u) h.toolInput?.(u.id, u.name, ev.delta.partial_json) }
          }
        }
        const fin = await s.finalMessage()
        if (process.env.BOATHOUSE_DEBUG_API) log.info('claude', '[claude] betas', { extra: [betas.join(','), 'usage', JSON.stringify(fin.usage)] })
        return fin
      } catch (e) {
        if (stalled && !req.signal?.aborted) throw new StreamStall(stallMs())
        if (e instanceof Anthropic.BadRequestError) {
          const m = e.message.toLowerCase()
          // Documented recovery: retry once without the thinking blocks, and keep them out for the session.
          if (!strip && /bound to a different conversation/.test(m)) {
            strip = true
            if (req.sessionId) noThinking.add(req.sessionId)
            log.warn('claude', '[claude] history changed under replayed thinking (400); retrying without thinking blocks')
            continue
          }
          if (fallbackOn && /fallback/.test(m)) {
            fallbackOn = false
            log.warn('claude', '[claude] server-side fallback beta rejected (400); continuing without it')
            continue
          }
          if (strictOn && STRICT_REJECTED.test(m)) {
            strictOn = false
            log.warn('claude', `[claude] strict tools rejected (400: ${e.message}); continuing without strict`)
            continue
          }
          if (searchOn && /defer_loading|tool_search|tool search/.test(m)) {
            searchOn = false
            log.warn('claude', '[claude] tool search / defer_loading rejected (400); continuing without it')
            continue
          }
          // A 400 may name just one of the two context features; if it only says "context_management", drop editing first, then compaction.
          const names = { edit: /clear_tool_uses|clear_at_least|exclude_tools|context-management-2025/.test(m), compact: /compact/.test(m), generic: /context_management|context management/.test(m) }
          if (contextEditOn && (names.edit || (names.generic && !names.compact))) {
            contextEditOn = false
            log.warn('claude', '[claude] context editing beta rejected (400); continuing without it')
            continue
          }
          if (compactOn && (names.compact || names.generic)) {
            compactOn = false
            log.warn('claude', '[claude] compaction beta rejected (400); continuing without it')
            continue
          }
        }
        throw e
      } finally {
        clearTimeout(timer)
        req.signal?.removeEventListener('abort', onAbort)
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
    }, { signal: AbortSignal.any([AbortSignal.timeout(REVIEW_TIMEOUT_MS), ...(req.signal ? [req.signal] : [])]) })
    req.onUsage?.(tokensOf(r as unknown as BetaMessage))
    const text = r.content.find((b) => b.type === 'text')
    if (!text || text.type !== 'text') throw new Error('Reviewer returned no text')
    return JSON.parse(text.text)
  }

  /** Same model/thinking/effort/tools as real traffic. The persona and tool breakpoints are already on the request; do not stamp the volatile tail. */
  async function prewarm(req: TurnRequest): Promise<BetaMessage> {
    const system = req.system
    const betas = [...(fallbackOn ? [FALLBACK_BETA] : []), ...(compactOn && req.compaction === true ? [COMPACT_BETA] : [])]
    return client.beta.messages.create(
      {
        model: req.model,
        max_tokens: 0,
        thinking: { type: 'adaptive', display: req.thinkingDisplay ?? 'summarized' },
        output_config: { effort: req.effort },
        system,
        messages: msgsFor(req, false),
        tools: toolsFor(req.tools),
        ...(betas.length ? { betas } : {}),
      },
      { signal: req.signal },
    )
  }

  return { stream, review, prewarm }
}

export interface Guards {
  usage: Usage
  settings(): Settings
  /** A call was refused for budget: pause that Bot's routines/heartbeat. */
  onBudgetRefusal(scope: 'total' | 'bot' | 'provider' | 'feature', agentId: string | undefined, message: string): void
  audit(kind: string, agentId: string | undefined, data: Record<string, unknown>): void
  trace?(row: Record<string, unknown>): void
  /** A turn call was answered by the owner's fallback model after the chosen one failed transiently. The caller posts the chat notice (once per turn). */
  onFallback?(info: { agentId: string | undefined; sessionId: string | undefined; signal: AbortSignal | undefined; from: string; to: string }): void
}

/** Sources whose budget refusal is silent: the call throws BudgetError but writes no audit row, pauses no Bot and raises no alert. Mutable on purpose: a plugin adds its own source at load. */
export const SILENT_BUDGET_SOURCES = new Set<string>(['activity', 'botid', 'crew-floor', 'crew-novelty', 'thread-title'])

/** Calls that are background or cosmetic: a different model answering them would cost more than the line is worth. */
const NO_FALLBACK_SOURCES = new Set(['activity', 'botid', 'crew-floor', 'crew-novelty', 'triage', 'thread-title'])
/** A failure the fallback model may answer: what retries already treat as transient, plus a rate limit that outlasted its backoff. Never auth, config, quota, refusal or invalid-request errors. */
function fallbackWorthy(e: unknown): boolean {
  if (OUT_OF_QUOTA.test(`${(e as any)?.code ?? ''} ${bodyType(e) ?? ''} ${(e as any)?.message ?? ''}`)) return false
  return isTransient(e) || isProviderRateLimit(e) || (e instanceof Anthropic.APIError && e.status === 429)
}
/** The Claude plan ran out under a turn nobody is watching: the one case a PlanStop may be answered by another model (attended chats stop and tell the owner). */
const planLimitInBackground = (e: unknown, model: string, source: string): boolean => e instanceof PlanStop && e.code === 'plan_limit' && model.startsWith('claude-cli:') && !['user', 'task', 'triage'].includes(source)
const onPlan = (m: string | undefined): boolean => !!m?.startsWith('claude-cli:')
/** The owner's Background model, else their fallback model; never a plan model (the plan just ran out), so a plan Background model goes straight to the fallback model. */
const backgroundFallback = (s: Settings): string | undefined => {
  const pick = s.reviewerModel !== REVIEWER_MODEL && !onPlan(s.reviewerModel) ? s.reviewerModel : s.fallbackModel
  return onPlan(pick) ? undefined : pick
}
/** The fallback model for a failed request, or undefined when it should not be used: none set, same model, or it cannot do what the request needs (tools, images, PDFs, size). */
function fallbackFor(fb: string | undefined, req: TurnRequest): string | undefined {
  if (!fb || fb === req.model || normModel(fb) === normModel(req.model)) return undefined
  const caps = capsOf(fb)
  const body = JSON.stringify(req.messages)
  if (req.tools.length && !caps.tools) return undefined
  if (/"type":"image"/.test(body) && !caps.vision) return undefined
  if (/"type":"document"/.test(body) && !caps.documents) return undefined
  if ((body.length + JSON.stringify(req.system).length + JSON.stringify(req.tools).length) / 4 > caps.contextWindow * 0.9) return undefined
  return fb
}

/** H1 + H7: every model call goes through here. Refuses when halted or over a daily cap, records usage after. */
export function withGuards(inner: ClaudeClient, g: Guards): ClaudeClient {
  const before = (agentId: string | undefined, source: string, model?: string): void => {
    if (g.settings().halted) throw new HaltedError('Tabs is stopped. Resume in Settings.')
    const over = g.usage.check(agentId, { source, model })
    if (!over) return
    if (SILENT_BUDGET_SOURCES.has(source)) throw new BudgetError(over.message) // a cosmetic line (activity, role label) or a crew router pick (no pick = the thread ends) never pauses a Bot or raises a budget alert
    g.audit('budget_refusal', agentId, { source, message: over.message, scope: over.scope, key: over.key })
    if (over.scope === 'total' || over.scope === 'bot') {
      g.usage.pause(over.scope === 'total' ? '' : agentId!, { daily: true })
      g.onBudgetRefusal(over.scope, agentId, over.message)
    }
    throw new BudgetError(over.message)
  }
  const billingOf = (model: string, paid?: { billing: BillingSource }): BillingSource => paid?.billing ?? (model.startsWith('local:') ? 'local' : 'api_key')
  const why = (paid?: { reason?: PayReason }) => ({ reason: paid?.reason })
  const record = (agentId: string | undefined, source: string, model: string, m: BetaMessage, latencyMs: number, child = false, ttftMs?: number, billing?: BillingSource, extra: { sessionId?: string; reason?: PayReason } = {}) => {
    const tokens = tokensOf(m)
    const paid = billing ?? billingOf(model)
    g.usage.record({ agentId, source, model, tokens, billing: paid, ...extra })
    g.trace?.({
      type: 'model', model, agentId, source, latencyMs, child, billing: paid,
      ...(ttftMs !== undefined ? { ttftMs } : {}),
      cacheHit: tokens.cacheRead > 0, costUsd: paid === 'subscription' ? 0 : estimateUsd(model, tokens),
      input: tokens.input, output: tokens.output, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite,
    })
  }
  return {
    async stream(req, h) {
      const source = req.source ?? 'user'
      before(req.agentId, source, req.model)
      const t0 = Date.now()
      let ttftMs: number | undefined
      const mark = () => { if (ttftMs === undefined) ttftMs = Date.now() - t0 }
      let words = 0
      let known: Tokens | undefined
      const handlers = {
        start(k: Parameters<typeof h.start>[0]) { mark(); h.start(k) },
        delta(k: Parameters<typeof h.delta>[0], t: string) { mark(); if (k === 'text') words += t.split(/\s+/).filter(Boolean).length; h.delta(k, t) }, // a word split across two deltas counts twice: close enough for copy
        usage(t: Tokens) { known = t },
        toolInput(id: string, name: string, j: unknown) { mark(); h.toolInput?.(id, name, j as never) },
        tool(name: string) { h.tool?.(name) },
      }
      let m: BetaMessage
      let sent: TurnRequest = req // becomes the fallback request when the fallback answers
      for (let attempt = 1; ; attempt++) {
        if (attempt > 1) before(req.agentId, source, req.model) // a retry is a new call: budget and halt are checked again
        try { m = await inner.stream(req, handlers); break } catch (e) {
          const d = errorDetails(e, req.model)
          // The provider bills what it started, so the usage seen so far is recorded the same way a finished call is; a failed attempt's tokens are spent even if the retry succeeds.
          if (known && known.input + known.output + known.cacheRead + known.cacheWrite > 0) {
            g.usage.record({ agentId: req.agentId, source, model: req.model, tokens: known, billing: billingOf(req.model, req.paid), sessionId: req.sessionId, ...why(req.paid) })
            known = undefined
          }
          if (e instanceof StreamStall && !(e instanceof TtftTimeout) && ttftMs !== undefined) e.words = words
          // An owner Stop is not a model failure.
          log[req.signal?.aborted || (e as Error)?.name === 'AbortError' ? 'debug' : 'warn']('claude', 'model stream failed', { model: req.model, source, agentId: req.agentId, attempt, streamed: ttftMs !== undefined, ...d })
          // Retry only before any output reached the caller (a retry after output would double it). Model calls only; tools never come through here.
          const delayMs = req.signal?.aborted || ttftMs !== undefined ? null : retryDelay(e, attempt)
          if (delayMs === null) {
            if (!req.signal?.aborted && (e as Error)?.name !== 'AbortError') g.trace?.({ type: 'model_error', terminal: true, attempts: attempt, provider: d.provider, status: d.status, code: d.code, streamed: ttftMs !== undefined, model: req.model, agentId: req.agentId, source })
            // One more try on the owner's fallback model: transient failures only, before any output, never after a Stop. The fallback call never falls back again (it goes straight to the client).
            const fb = req.signal?.aborted || (e as Error)?.name === 'AbortError' || ttftMs !== undefined || NO_FALLBACK_SOURCES.has(source) ? undefined
              : planLimitInBackground(e, req.model, source) ? fallbackFor(backgroundFallback(g.settings()), req)
              : !fallbackWorthy(e) ? undefined : fallbackFor(g.settings().fallbackModel, req)
            if (fb) {
              const fbReq: TurnRequest = { ...req, model: fb, paid: undefined }
              known = undefined
              try {
                before(req.agentId, source, fb)
                m = await inner.stream(fbReq, handlers)
                sent = fbReq
                req.answeredBy = fb
                if (fbReq.paid) req.paid = fbReq.paid // the loop reads billing from the request it sent
                log.warn('claude', 'model unavailable, answered by the fallback model', { from: req.model, to: fb, source, agentId: req.agentId, ...d })
                g.trace?.({ type: 'model_fallback', from: req.model, to: fb, provider: d.provider, status: d.status, code: d.code, agentId: req.agentId, source })
                try { g.onFallback?.({ agentId: req.agentId, sessionId: req.sessionId, signal: req.signal, from: req.model, to: fb }) } catch { /* a notice must never fail the reply */ }
                break
              } catch (e2) {
                // The fallback's own failure is not what the owner chose to run: the original error surfaces. Tokens it did spend are still recorded.
                const spent = known as Tokens | undefined // set by the handlers during the call
                if (spent && spent.input + spent.output + spent.cacheRead + spent.cacheWrite > 0) g.usage.record({ agentId: req.agentId, source, model: fb, tokens: spent, billing: billingOf(fb, fbReq.paid), sessionId: req.sessionId, ...why(fbReq.paid) })
                log.warn('claude', 'fallback model failed too', { from: req.model, to: fb, source, agentId: req.agentId, ...errorDetails(e2, fb) })
              }
            }
            throw e
          }
          if (e instanceof StreamStall) h.retrying?.()
          g.trace?.({ type: 'model_retry', attempt, provider: d.provider, status: d.status, code: d.code, delayMs, model: req.model, agentId: req.agentId, source })
          await new Promise<void>((ok) => { const t = setTimeout(ok, delayMs); req.signal?.addEventListener('abort', () => (clearTimeout(t), ok()), { once: true }) })
          if (req.signal?.aborted) throw e
        }
      }
      const latencyMs = Date.now() - t0
      // A tool block that arrives whole has no streamed token; the reply itself is the first byte.
      record(req.agentId, source, sent.model, m, latencyMs, req.child === true, ttftMs ?? latencyMs, billingOf(sent.model, sent.paid), { sessionId: req.sessionId, ...why(sent.paid) })
      return m
    },
    interrupt: (agentId, sessionId) => inner.interrupt?.(agentId, sessionId) ?? false,
    async review(req) {
      const source = req.source ?? 'reviewer'
      before(req.agentId, source, req.model)
      const t0 = Date.now()
      let tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
      const sent: ReviewRequest = { ...req }
      sent.onUsage = (t) => { tokens = t; g.usage.record({ agentId: req.agentId, source, model: req.model, tokens: t, billing: billingOf(req.model, sent.paid), sessionId: req.sessionId, ...why(sent.paid) }) }
      const out = await inner.review(sent)
      const latencyMs = Date.now() - t0
      const billing = billingOf(req.model, sent.paid)
      g.trace?.({
        type: 'model', model: req.model, agentId: req.agentId, source, latencyMs, ttftMs: latencyMs, child: false, billing,
        input: tokens.input, output: tokens.output, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite,
        cacheHit: tokens.cacheRead > 0, costUsd: billing === 'subscription' ? 0 : estimateUsd(req.model, tokens),
      })
      return out
    },
    ...(inner.complete && {
      async complete(req: CompletionRequest) {
        before(req.agentId, req.source, req.model)
        const t0 = Date.now()
        let tokens: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
        const sent: CompletionRequest = { ...req }
        // No retry loop and no fallback model: a dropped completion is not worth a second call.
        sent.onUsage = (t) => { tokens = t; g.usage.record({ agentId: req.agentId, source: req.source, model: req.model, tokens: t, billing: billingOf(req.model, sent.paid), ...why(sent.paid) }) }
        const out = await inner.complete!(sent)
        const latencyMs = Date.now() - t0
        const billing = billingOf(req.model, sent.paid)
        g.trace?.({
          type: 'model', model: req.model, agentId: req.agentId, source: req.source, latencyMs, ttftMs: latencyMs, child: false, billing,
          input: tokens.input, output: tokens.output, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite,
          cacheHit: tokens.cacheRead > 0, costUsd: billing === 'subscription' ? 0 : estimateUsd(req.model, tokens),
        })
        return out
      },
    }),
    ...(inner.canComplete && { canComplete: (m: string) => inner.canComplete!(m) }),
    ...(inner.limitedUntil && { limitedUntil: (m: string, s: string) => inner.limitedUntil!(m, s) }),
    ...(inner.runsUnattended && { runsUnattended: (m: string, s: string) => inner.runsUnattended!(m, s) }),
    slowReview: (m: string) => inner.slowReview?.(m) ?? false, // read at call time: the inner client may gain it later
    ...(inner.prewarm && {
      async prewarm(req: TurnRequest) {
        before(req.agentId, 'prewarm', req.model)
        const t0 = Date.now()
        const m = await inner.prewarm!(req)
        record(req.agentId, 'prewarm', req.model, m, Date.now() - t0, false, undefined, billingOf(req.model, req.paid), { sessionId: req.sessionId, ...why(req.paid) })
        return m
      },
    }),
  }
}

const NET_CODES = /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|ENOTFOUND|EAI_AGAIN)$/
const causes = (e: unknown): any[] => { const out: any[] = []; for (let c = (e as any)?.cause; c && out.length < 3; c = c.cause) out.push(c); return out }
const bodyType = (e: unknown): string | undefined => { const b = (e as any)?.error; return b?.error?.type ?? b?.type }
export const isNodeNet = (e: unknown): boolean =>
  (e instanceof TypeError && /fetch failed|terminated/i.test(e.message)) || [e, ...causes(e)].some((c) => NET_CODES.test(c?.code ?? ''))

/** Plain (log-safe) description of a model failure: provider, status, code, request id, message and the cause chain. */
export function errorDetails(e: unknown, model?: string): Record<string, unknown> {
  const x = e as any
  const provider = e instanceof ProviderError ? e.provider : e instanceof Anthropic.APIError || e instanceof Anthropic.APIConnectionError ? 'anthropic' : model?.includes(':') ? model.split(':')[0] : undefined
  return {
    provider, name: x?.name, status: x?.status, code: x?.code ?? bodyType(e), requestId: x?.requestId ?? x?.requestID ?? undefined, message: x?.message ?? String(e),
    causes: causes(e).map((c) => `${c.name ?? 'Error'}${c.code ? ` ${c.code}` : ''}: ${c.message ?? c}`),
  }
}

/** Provider-sent wait in ms (retry-after-ms, retry-after seconds, or ProviderError.retryAfter); undefined when absent. */
function retryAfterMs(e: unknown): number | undefined {
  const h = (e as any)?.headers
  const get = (k: string): string | null | undefined => (typeof h?.get === 'function' ? h.get(k) : h?.[k])
  const ms = Number(get('retry-after-ms'))
  if (get('retry-after-ms') && Number.isFinite(ms) && ms >= 0) return ms
  const raw = get('retry-after') ?? (e as any)?.retryAfter
  const sec = Number(raw)
  return raw !== undefined && raw !== null && raw !== '' && Number.isFinite(sec) && sec >= 0 ? sec * 1000 : undefined
}
const OUT_OF_QUOTA = /usage.?limit|plan.?limit|quota|credit balance|insufficient|billing/i
const RATE_CODE = /^rate_limit(_exceeded|ed)$/i
/** A short provider rate limit (per-minute tokens/requests), HTTP 429 or an in-stream failure with no status; never a usage/quota/plan stop. */
function isProviderRateLimit(e: unknown): boolean {
  if (!(e instanceof ProviderError) || e.resetsInSeconds !== undefined || e.resetsAt !== undefined) return false
  if (OUT_OF_QUOTA.test(`${e.code ?? ''} ${e.message}`)) return false
  return e.status === 429 || RATE_CODE.test(e.code ?? '')
}
/** "try again in 1.156s" / "in 20ms" / "in 1m3s" from a provider message, in ms. */
function messageWaitMs(msg: string): number | undefined {
  const m = /try again in ((?:\d+(?:\.\d+)?(?:ms|[smh]))+)/i.exec(msg)
  if (!m) return undefined
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const
  let t = 0
  for (const [, n, u] of m[1]!.matchAll(/(\d+(?:\.\d+)?)(ms|[smh])/gi)) t += Number(n) * unit[u!.toLowerCase() as keyof typeof unit]
  return t
}

/**
 * Wait before retry number `attempt` (1 = the first retry) of a model call that failed before streaming, or null when the failure is terminal.
 * Transient set only (see isTransient) plus two retries of an Anthropic 429 (the SDK no longer retries). Backoff 500ms·2^(n-1) ±20%, cap 8s;
 * a provider Retry-After wins when it is at most 30s, a longer one gives up. A ProviderError rate limit (429, or the in-stream `rate_limit_exceeded` that has no status) gets 2 retries
 * waiting the provider hint (retryAfter, else "try again in 1.2s" from the message) but at least 4 steps; plan usage limits (resetsInSeconds/resetsAt) never. Quota/usage-limit, auth, invalid-request and context errors are never retried.
 */
export function retryDelay(e: unknown, attempt: number): number | null {
  if (attempt > MAX_RETRIES) return null
  if (e instanceof StreamStall && attempt > 1) return null // each attempt is a silent stall-long wait (90s; ttft 3min); one retry, not 5x
  const x = e as any
  if (OUT_OF_QUOTA.test(`${x?.code ?? ''} ${bodyType(e) ?? ''} ${x?.message ?? ''}`)) return null
  const step = guardTiming.retryMs
  const backoff = Math.min(step * 2 ** (attempt - 1), step * 16) * (0.8 + Math.random() * 0.4)
  if (isProviderRateLimit(e)) {
    if (attempt > 2) return null
    const hint = retryAfterMs(e) ?? messageWaitMs((e as Error).message)
    if (hint !== undefined && hint > MAX_RETRY_AFTER_MS) return null
    return Math.round(Math.max(hint !== undefined ? hint * guardTiming.scale : backoff, step * 4))
  }
  const ra = retryAfterMs(e)
  if (ra !== undefined && ra > MAX_RETRY_AFTER_MS) return null
  const wait = ra !== undefined ? ra * guardTiming.scale : backoff
  if (e instanceof Anthropic.APIError && e.status === 429) return attempt > 2 ? null : Math.round(ra !== undefined ? wait : Math.max(backoff, step * 4))
  return isTransient(e) ? Math.round(wait) : null
}

/** A failure a second attempt can plausibly fix: dropped connection, overload, 408/409, 5xx, a stalled stream. Never aborts, 4xx (incl. 429), plan/budget/halt errors. */
export function isTransient(e: unknown): boolean {
  if (e instanceof StreamStall) return true
  if (e instanceof PlanStop || (e as Error)?.name === 'AbortError') return false
  if (e instanceof Anthropic.APIUserAbortError) return false
  if (e instanceof Anthropic.APIConnectionError) return true
  if (e instanceof Anthropic.APIError) return [408, 409, 500, 502, 503, 504, 529].includes(e.status as number) || (e.status === undefined && ['overloaded_error', 'api_error'].includes(bodyType(e) ?? ''))
  if (e instanceof ProviderError) return e.status !== undefined ? e.status >= 500 || e.status === 408 || e.status === 409 : !e.code || /server_error|overloaded|internal_error/i.test(e.code)
  return isNodeNet(e)
}

const LOST = (e: unknown): string => { const c = causes(e)[0]; return `Lost connection to the model provider${c?.message ? ` (${c.message})` : ''}; try again` }

/** One short, single-line, secret- and path-free snippet of a provider message for the transcript; '' when it looks like a blob. */
export function safeProviderText(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let t = raw.trim()
  if (/^[<{[]/.test(t)) return ''
  const home = homedir()
  if (home.length > 1) t = t.split(home).join('~')
  t = redact(t).replace(/\s+/g, ' ')
  return t.length > 200 ? `${t.slice(0, 199)}…` : t
}
const ANTHROPIC_BODY: Record<string, string> = {
  invalid_request_error: 'The model provider rejected the request',
  authentication_error: 'The Claude API key was rejected',
  permission_error: 'The Claude API key is not allowed to do that',
  not_found_error: 'The model provider could not find that model or resource',
  request_too_large: 'The request was too large for the model provider',
  billing_error: 'The Claude account has a billing problem',
}

/** Human-readable message for the transcript `error` entry. */
export function describeApiError(e: unknown): { message: string; code?: string } {
  if (e instanceof StreamStall && !(e instanceof TtftTimeout)) return { message: e.words === undefined ? "The model didn't start responding" : `The model stopped responding${e.words ? ` after ${e.words} word${e.words === 1 ? '' : 's'}` : ' mid-answer'}`, code: 'timeout' }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return { message: "The model didn't start responding in time", code: 'timeout' }
  if (e instanceof Anthropic.APIConnectionError) return { message: LOST(e), code: 'network' }
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529 || e.status === 503 || bodyType(e) === 'overloaded_error') return { message: 'Model provider is overloaded', code: 'overloaded' }
    if (e.status === 429) return { message: 'Rate limited by the model provider; try again shortly', code: 'rate_limited' }
    if (e.status === 401) return { message: 'The Claude API key was rejected', code: 'auth' }
    const bt = bodyType(e)
    if (/credit balance|billing/i.test(String((e as any).error?.error?.message ?? ''))) return { message: ANTHROPIC_BODY.billing_error!, code: 'api_error' }
    const known = bt ? ANTHROPIC_BODY[bt] : e.status === 413 ? ANTHROPIC_BODY.request_too_large : undefined
    if (known) return { message: known, code: 'api_error' }
    const m = safeProviderText((e as any).error?.error?.message ?? (e as any).error?.message)
    return { message: `${e.status ? `Model error (${e.status})` : 'Anthropic error'}${m ? `: ${m}` : ''}`, code: 'api_error' }
  }
  if (e instanceof TtftTimeout) return { message: `The model didn't start answering within ${e.capMs >= 60_000 ? `${+(e.capMs / 60_000).toFixed(1)} minutes` : `${Math.round(e.capMs / 1000)}s`}`, code: 'timeout' }
  if (e instanceof NeedsUnattendedModel) return { message: e.message, code: e.code }
  if (e instanceof ConfigError) return { message: e.message, code: 'config' }
  if (e instanceof BudgetError) return { message: e.message, code: 'budget' }
  if (e instanceof HaltedError) return { message: e.message, code: 'halted' }
  if (e instanceof PlanStop) return { message: e.message, code: e.code }
  if (e instanceof ProviderError) {
    if (e.status === 401 || e.status === 403) return { message: e.provider === 'OpenAI' ? 'ChatGPT rejected the sign-in. Sign in again in Settings → Models.' : `The ${e.provider} API key was rejected`, code: 'auth' }
    if (e.status === 429) return { message: 'Rate limited by the model provider; try again shortly', code: 'rate_limited' }
    if (e.status === 503 || e.status === 529 || (e.status ?? 0) >= 500) return { message: 'Model provider is overloaded', code: 'overloaded' }
    if (isProviderRateLimit(e)) return { message: 'Rate limited by the model provider; try again shortly', code: 'rate_limited' } // in-stream failures carry the org id in their text
    const m = safeProviderText(e.message)
    if (e.status === undefined) return { message: `${e.provider} error${m ? `: ${m}` : ''}${e.code ? ` (${safeProviderText(e.code)})` : ''}`, code: 'api_error' }
    return { message: `Model error (${e.status})${m ? `: ${m}` : ''}`, code: 'api_error' }
  }
  if (isNodeNet(e)) return { message: LOST(e), code: 'network' }
  if (e instanceof HttpError) return { message: safeProviderText(e.message) || 'Something went wrong; try again', code: 'internal' }
  return { message: 'Something went wrong; try again', code: 'internal' } // raw text stays in the log (loop.ts turn failed)
}

/** A 400 that blames an image block in the history (too large, bad dimensions, undecodable). */
export function isImageError(e: unknown): boolean {
  const x = e as { status?: number; message?: string }
  if (e instanceof PlanImageRejected) return true
  return x?.status === 400 && /image\.source|image dimensions|image exceeds|could not process image/i.test(x.message ?? '')
}
