import type { Msg } from './claude.js'

/**
 * Request-time tool-result clearing for providers with no native context editing, and the last-resort recovery from a context-length error.
 * Generic core plumbing: the stored history is never touched, only the copy sent to the model. Once a result is cleared in a session it stays
 * cleared in every later request (an in-memory id set), so the prompt prefix is byte-stable and the cache only breaks when new results are cleared.
 */
export const STUB = '[Cleared to save context. Re-run the tool or use output_read if you need it again.]'
const KEEP_TOOLS = new Set(['todo_write']) // mirrors exclude_tools in claude.ts
const OVERFLOW_KEEP = 2
const MAX_SESSIONS = 200
/** Per process, backed by `persist` (kv) so a restart re-applies the same clears and the request prefix stays put. Insertion order = last use. */
const cleared = new Map<string, Set<string>>()
export const forgetCleared = (sessionId: string): void => { cleared.delete(sessionId) }

const STUB_TOKENS = Math.ceil(STUB.length / 4)
const IMAGE_TOKENS = 1500
const OVERFLOW = /context.?length|context.?window|context size|n_ctx|maximum context|prompt is too long|input is too long|too many tokens|exceeds the (?:model|context)|request_too_large|reduce the length/i

/** A model call refused because the prompt does not fit (OpenAI, Fireworks, local servers, Anthropic shapes). */
export function isContextOverflow(e: unknown): boolean {
  const x = e as { status?: number; code?: unknown; type?: unknown; message?: unknown; error?: { error?: { type?: unknown; message?: unknown }; message?: unknown } }
  if (x?.status !== undefined && ![400, 413, 422].includes(x.status)) return false
  const text = `${String(x?.code ?? '')} ${String(x?.type ?? '')} ${String(x?.error?.error?.type ?? '')} ${String(x?.error?.error?.message ?? x?.error?.message ?? '')} ${String(x?.message ?? '')}`
  return OVERFLOW.test(text)
}

type Block = { type: string; [k: string]: unknown }
const blocksOf = (m: Msg): Block[] => (typeof m.content === 'string' ? [] : (m.content as unknown as Block[]))

function tokensOfBlock(b: Block): number {
  if (b.type === 'image') return IMAGE_TOKENS
  if (b.type === 'text') return Math.ceil(String(b.text ?? '').length / 4)
  if (b.type === 'tool_result') return typeof b.content === 'string' ? Math.ceil(b.content.length / 4) : Array.isArray(b.content) ? (b.content as Block[]).reduce((n, c) => n + tokensOfBlock(c), 0) : 0
  return Math.ceil(JSON.stringify(b).length / 4)
}
/** chars/4 of the messages, images flat. Real usage is only known after the call, so this is the pre-flight guess. */
export const estimateMessages = (messages: Msg[]): number =>
  messages.reduce((n, m) => n + (typeof m.content === 'string' ? Math.ceil(m.content.length / 4) : blocksOf(m).reduce((k, b) => k + tokensOfBlock(b), 0)), 0)

export interface GuardOpts {
  sessionId: string
  /** 'pressure' for providers without native editing, 'overflow' after a context-length error, 'off' only re-applies earlier clears. */
  mode: 'pressure' | 'overflow' | 'off'
  window: number
  trigger: number
  keep: number
  atLeast: number
  /** Tokens of the system prompt and tool definitions, which ride along with every request. */
  overhead: number
  /** Where the cleared ids are kept across restarts. */
  persist?: { load(): string[]; save(ids: string[]): void }
}
export interface GuardResult { messages: Msg[]; est: number; cleared: number; kept: number; reason?: 'pressure' | 'overflow' }

const stubbed = (messages: Msg[], ids: Set<string>): Msg[] => messages.map((m) => {
  if (!blocksOf(m).some((b) => b.type === 'tool_result' && ids.has(String(b.tool_use_id)))) return m
  return { ...m, content: blocksOf(m).map((b) => (b.type === 'tool_result' && ids.has(String(b.tool_use_id)) ? { type: 'tool_result', tool_use_id: b.tool_use_id, ...(b.is_error ? { is_error: true } : {}), content: STUB } : b)) } as unknown as Msg
})

export function guardContext(messages: Msg[], o: GuardOpts): GuardResult {
  const done = cleared.get(o.sessionId) ?? new Set<string>(o.persist?.load() ?? [])
  cleared.delete(o.sessionId) // re-set below: the eviction drops the least recently used session, not the long-lived main chat
  const names = new Map<string, string>()
  const results: { id: string; tokens: number; name: string }[] = []
  for (const m of messages) for (const b of blocksOf(m)) {
    if (b.type === 'tool_use') names.set(String(b.id), String(b.name))
    else if (b.type === 'tool_result') results.push({ id: String(b.tool_use_id), tokens: tokensOfBlock(b), name: names.get(String(b.tool_use_id)) ?? '' })
  }
  // Earlier clears are re-applied first so the estimate is what would really be sent.
  const base = done.size ? stubbed(messages, done) : messages
  let est = o.overhead + estimateMessages(base)
  const keep = o.mode === 'overflow' ? OVERFLOW_KEEP : o.keep
  const recent = new Set(results.slice(Math.max(0, results.length - keep)).map((r) => r.id))
  const eligible = results.filter((r) => !done.has(r.id) && !recent.has(r.id) && !KEEP_TOOLS.has(r.name) && r.tokens > STUB_TOKENS * 2)
  const limit = Math.min(o.trigger, Math.floor(o.window * 0.8))
  const reason = o.mode === 'overflow' ? 'overflow' as const : o.mode === 'pressure' && est > limit ? 'pressure' as const : undefined
  const fresh = new Set<string>()
  if (reason) {
    let freed = 0
    for (const r of eligible) {
      if (reason === 'pressure' && freed >= o.atLeast && est - freed <= limit) break // oldest first: at least one chunk, and on until the request is under the trigger (a restarted process would otherwise fail first)
      fresh.add(r.id); freed += r.tokens - STUB_TOKENS
    }
    est -= freed
  }
  const all = new Set([...done, ...fresh])
  if (all.size) {
    cleared.set(o.sessionId, all)
    if (cleared.size > MAX_SESSIONS) cleared.delete(cleared.keys().next().value!)
    if (fresh.size) o.persist?.save([...all])
  }
  return { messages: fresh.size ? stubbed(messages, all) : base, est, cleared: fresh.size, kept: results.filter((r) => !all.has(r.id)).length, ...(fresh.size ? { reason } : {}) }
}

/** Last resort after a context-length error with nothing left to clear: drop the oldest whole turns (never the folded summaries at the head, never the current turn) until the estimate fits `budget`. */
export function trimOldTurns(messages: Msg[], budget: number): Msg[] | undefined {
  const plain = (m: Msg) => m.role === 'user' && !blocksOf(m).some((b) => b.type === 'tool_result')
  let head = 0
  while (head < messages.length && /^<ctx id=/.test(messageText(messages[head]!))) head++
  const starts = messages.flatMap((m, i) => (i >= head && plain(m) ? [i] : []))
  if (starts.length < 2) return undefined // one turn: nothing older to drop
  for (const k of starts.slice(1)) {
    const out = [...messages.slice(0, head), ...messages.slice(k)]
    if (k === starts[starts.length - 1] || estimateMessages(out) <= budget) return out
  }
  return undefined
}
const messageText = (m: Msg): string => typeof m.content === 'string' ? m.content : blocksOf(m).map((b) => (b.type === 'text' ? String(b.text ?? '') : '')).join('')
