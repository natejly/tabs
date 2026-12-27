import { finishedBlocks } from './composerPrefs'
import { classifyNotice, noReplyHoldback, scrubSecrets, stepPhrase, stripInjected, stripNoReply, toolLabel, type Entry, type EntryBody, type Settings, type TurnStats } from '@boathouse/protocol'
import { botToolKind } from './exchanges'
import { formatTokens, formatUsd } from './format'
import { pluginDecisionWidgets } from '../plugins/registry'

/** Entry kinds that are always part of a simple chat: messages, replies, and anything that needs the owner or hands them something. */
const SIMPLE = new Set<EntryBody['kind']>([
  'user_message', 'assistant_text', 'approval', 'outbox', 'widget', 'suggestion', 'artifact', 'document', 'digest', 'error', 'notice', 'routine_report', 'event_line', 'plan',
])

/** Read and search tools: one collapsed line in the chat, never a card. */
const READ_TOOL = /^(web_search|web_fetch|memory_recall|memory_zoom|conversation_search|canvas_read|canvas_list|file_read|file_list|routine_list|host_session_read)$|_(read_file|list_directory)$|^(Read|Grep|Glob|WebFetch)$/
export const isReadTool = (name: string): boolean => READ_TOOL.test(name)

/** Cards the owner approves, edits, or sends. Everything else is a line. */
const DECISION_WIDGET = new Set([
  'core.choice', 'core.confirm', 'core.plan', 'core.questions', 'core.notice', 'core.connect',
  'computer.newfiles', 'computer.handoff', 'computer.start', 'claude-code.allow_repo', 'claude-code.questions', 'meetings.card',
])
export const decisionWidget = (type: string): boolean => DECISION_WIDGET.has(type) || pluginDecisionWidgets.has(type) || /purchase|checkout/i.test(type)

/** Widget cards the owner answers or acknowledges; once `done` they leave the chat (the choice already reached the Bot). Informational cards (delivered files, results) are not here. */
const SETTLES_WHEN_DONE = new Set([
  'core.choice', 'core.confirm', 'core.plan', 'core.questions', 'core.notice', 'core.connect',
  'computer.newfiles', 'computer.handoff', 'claude-code.allow_repo', 'claude-code.questions', 'claude-code.import', 'claude-code.link-machine', 'google.draft', 'google.event',
])

/**
 * The one rule for "this card was answered, acknowledged or can no longer be answered": it leaves the chat (Dev mode keeps everything).
 * Anything that still needs the owner (pending, failed, needs connection) stays.
 */
export function isSettledCard(b: EntryBody, dev: boolean): boolean {
  if (dev) return false
  switch (b.kind) {
    case 'approval': return (b.decidedBy === 'user' && (b.status === 'approved' || b.status === 'denied')) || b.status === 'expired' || b.status === 'skipped' || b.status === 'stopped'
    case 'widget':
      if (b.state !== 'done' || !SETTLES_WHEN_DONE.has(b.type)) return false
      return b.type !== 'core.notice' || (Array.isArray((b.data as { actions?: unknown[] } | null)?.actions) && (b.data as { actions: unknown[] }).actions.length > 0) // an action-less notice is a line, not a card
    case 'suggestion': return b.status === 'dismissed' || (b.status === 'accepted' && b.note !== 'needs connection')
    case 'outbox': return b.status === 'cancelled' // a sent hold stays as one quiet "Sent" line (OutboxCard)
    default: return false
  }
}

/** What a surface shows of its tool calls (Settings > Chat). */
export type ToolCalls = 'all' | 'failures' | 'hidden'
export type ToolSurface = 'bot' | 'code'
type ToolSettings = Pick<Settings, 'showBotToolCalls' | 'showCodeToolCalls' | 'botToolFailuresOnly' | 'codeToolFailuresOnly' | 'toolCallFilter'>

/** Failures only, per surface. A surface with no choice of its own follows the old shared filter. */
const failuresFor = (s: Partial<ToolSettings>, where: ToolSurface): boolean => (where === 'bot' ? s.botToolFailuresOnly : s.codeToolFailuresOnly) ?? s.toolCallFilter === 'failures'
export function toolCalls(s: Partial<ToolSettings>, where: ToolSurface): ToolCalls {
  // Bot chats hide them unless turned on; coding sessions show them unless turned off.
  const shown = where === 'bot' ? s.showBotToolCalls === true : s.showCodeToolCalls !== false
  return !shown ? 'hidden' : failuresFor(s, where) ? 'failures' : 'all'
}
export function toolCallsPatch(where: ToolSurface, v: ToolCalls): Partial<ToolSettings> {
  const failures = v === 'failures'
  if (where === 'bot') return { showBotToolCalls: v !== 'hidden', ...(v === 'hidden' ? {} : { botToolFailuresOnly: failures }) }
  return { showCodeToolCalls: v !== 'hidden', ...(v === 'hidden' ? {} : { codeToolFailuresOnly: failures }) }
}
/** Zen shares `toolCallFilter` with the old failures choice: each surface's choice is written down first, so Zen off brings it back. */
export const zenPatch = (s: Partial<ToolSettings>, on: boolean): Partial<ToolSettings> => ({ toolCallFilter: on ? 'zen' : 'all', botToolFailuresOnly: failuresFor(s, 'bot'), codeToolFailuresOnly: failuresFor(s, 'code') })

/** The one visibility rule for the transcript: Dev mode off = simple chat, on = everything. */
/** A reply's text as shown: NO_REPLY (whole, trailing, or still streaming in) never appears. */
export const replyText = (b: { text: string; streaming?: boolean }): string => stripInjected(b.streaming ? noReplyHoldback(b.text) : stripNoReply(b.text))

/** `showTools` false (Settings > Chat > Tool calls in Bot chats: Hidden) drops the tool rows; Bot-to-Bot cards, replies, media, errors and approvals stay. */
export function visibleEntry(e: Entry, dev: boolean, showTools = true, failuresOnly = false, streamParagraphs = false): boolean {
  const b = e.body
  if (!dev && b.kind === 'notice' && classifyNotice(b.text) === 'status') return false // passing status (a fallback model, a retry, a restart) is a toast now; rows older servers stored stay out of the chat
  if (b.kind === 'user_message' && b.withdrawn) return false // the owner took it back from the queue (Edit or Remove)
  if (b.kind === 'notice' && b.fresh) return false // /clear's cut marker: the Show earlier messages button is the only trace, no sentence
  if (b.kind === 'assistant_text' && b.text.trim() && !replyText(b).trim()) return false // NO_REPLY
  if (b.kind === 'assistant_text' && !b.streaming && !b.text.trim()) return false // a dropped narration
  if (!dev && b.kind === 'assistant_text' && isStockAck(b.text)) return false // the status line shows the wait; the real reply is the bubble
  if (isSettledCard(b, dev)) return false
  if (!dev && b.kind === 'approval' && (b.status === 'approved' || b.status === 'auto_approved') && b.open?.kind === 'code') return false // a coding session's settled approval is a line of that session's own tab ("Approved: Claude Code: Write" x4 in the chat is bookkeeping); a pending or denied one stays
  if (b.kind === 'widget' && b.type === 'claude-code.session') return false // a delegated session lives in the rail, side panel and Sessions list, not as a chat card
  if (b.kind === 'tool_call' && b.name === 'todo_write') return false // the plan shows as its card: docked above the composer while it runs, one line in the transcript
  if (b.kind === 'tool_call' && b.name === 'pass') return false // a Bot declining the floor: never shown
  if (b.kind === 'tool_call' && botToolKind(b.name, b.input)) return !b.via || dev // Bot-to-Bot cards are part of the chat in every mode
  if (b.kind === 'tool_call') return showTools && (!failuresOnly || b.status !== 'done') // the command list shows in every mode unless the owner turned tool calls off
  if (!dev && b.kind === 'widget' && !decisionWidget(b.type)) return false // a non-decision widget is a tool line
  if (b.kind === 'assistant_text' && b.streaming) return streamParagraphs && !!finishedBlocks(replyText(b)) // Show replies: when finished, or by paragraph. Dev mode too
  if (dev) return true
  if (!SIMPLE.has(b.kind)) return false // thinking, tool calls, routine/task events
  return !(b.kind === 'user_message' && b.initiator !== 'user' && !b.from) // "Routine fired" prompts are noise
}

/**
 * Zen (Settings > Chat > Tool calls): of the Bot's replies between two owner messages only the last one stays, so the chat reads as prompt and final answer.
 * Approvals, questions, errors and cards are not replies and stay. Dev mode and Find keep everything (callers skip this).
 */
export function zenEntries<T extends { body: EntryBody }>(entries: readonly T[]): T[] {
  const drop = new Set<number>()
  let seenFinal = false
  for (let i = entries.length - 1; i >= 0; i--) {
    const b = entries[i]!.body
    if (b.kind === 'user_message' && b.initiator === 'user') seenFinal = false
    else if (b.kind === 'assistant_text' && (b.streaming || b.text.trim())) { if (seenFinal) drop.add(i); else seenFinal = true }
  }
  return drop.size ? entries.filter((_, i) => !drop.has(i)) : [...entries]
}

/** Drops an event line identical (text and items) to the previous visible entry's, for transcripts that already hold a repeat. Input is already filtered by visibleEntry. */
export function dedupeEventLines(entries: Entry[]): Entry[] {
  const same = (a: EntryBody, b: EntryBody) => a.kind === 'event_line' && b.kind === 'event_line' && a.text === b.text && (a.items ?? []).join('\n') === (b.items ?? []).join('\n')
  return entries.filter((e, i) => i === 0 || !same(e.body, entries[i - 1]!.body))
}

export const PLAIN_ERROR = 'Something went wrong.'
/** A send that never reached the server. The Composer restores the draft on any failure, so "kept" is true; it does not auto-resend. Agrees with the "Reconnecting…" strip. */
export const OFFLINE_ERROR = "Tabs can't reach its server. Your message is kept; it is sent when it reconnects, or press Retry."
/** The same dropped connection while saving a file edit: no message is involved, and the editor does retry the pending text. */
export const FILE_OFFLINE_ERROR = "Couldn't save. Tabs will retry when the connection is back."
/** fetch rejects with a TypeError when the connection fails (Chromium "Failed to fetch", undici "fetch failed"); an HTTP error is an ApiError instead. */
export const isNetworkError = (e: unknown): boolean => e instanceof TypeError && /failed to fetch|fetch failed|network|load failed/i.test(e.message)

/** Raw-looking text: multi-line, JSON, stack frames, Error:/provider/snake_case codes, errno codes, runtime messages, SQLite, HTTP statuses, the bare "Something went wrong; try again" of claude.ts. Keep in step with Swift `Visibility.errorText`. */
export const technicalError = (raw: string) => /^[{[]/.test(raw) || raw.length > 160 || /\n|\bat \S+ \(|\.[cm]?[jt]sx?:\d+|\b\w*error\s*[:(]|\banthropic error|\b[a-z]+_error\b|\bE(?:NOENT|ACCES|PERM|EXIST|ISDIR|NOTDIR|PIPE|CONN\w*|TIMEDOUT|NOTFOUND|AI_AGAIN)\b|\bUND_ERR_\w*|fetch failed|^something went wrong; try again$|unexpected token|cannot read propert|is not a function|\bundefined\b|sqlite|\b(?:http|status(?: code)?)\s*:?\s*\d{3}\b/i.test(raw)

/** Error as shown: a plain sentence always; the raw message and code only in Dev mode. */
export function errorView(b: Extract<EntryBody, { kind: 'error' }>, dev: boolean): { text: string; detail?: string; retry: boolean } {
  const raw = b.message.trim()
  const clean = raw.replace(/^(Lost connection[^(\n]*) \([^\n]*\)(;[^\n]*)?$/, '$1$2') // drop the raw cause
  const generic = b.code === 'api_error' || technicalError(clean)
  return dev ? { text: generic ? PLAIN_ERROR : raw.split('\n')[0]!, detail: b.code ? `${raw}\n(${b.code})` : raw, retry: false } : { text: generic ? PLAIN_ERROR : clean, retry: generic }
}

/** What Electron puts before a message the app's main process threw. Only a plain Error's: any other kind stays technical. */
const FROM_MAIN = /^Error invoking remote method '[^']*': Error: /
/** What a normal-mode banner shows. Dev mode keeps the raw message. */
export function shownError(raw: string, dev: boolean): string {
  return dev ? raw : errorView({ kind: 'error', message: raw.replace(FROM_MAIN, '') }, false).text
}

/** The owner's last message, for a Try again button. */
export function retryText(entries: { body: EntryBody }[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const b = entries[i]!.body
    if (b.kind === 'user_message' && b.initiator === 'user' && b.text.trim()) return b.text
  }
  return null
}

const STOCK_ACK = new Set([
  'on it', 'on it, checking now', 'working on it', 'working on it in the main chat', 'checking now',
])

/** A whole reply or status line that is only a stock acknowledgement. */
export function isStockAck(text: string): boolean {
  const parts = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!])\s+/).map((s) => s.replace(/[.!…]+$/u, '').trim().toLowerCase()).filter(Boolean)
  return parts.length > 0 && parts.every((p) => STOCK_ACK.has(p))
}

/** Shimmer status line. Blank or stock activity returns null; callers fall back to "Thinking". */
export function presenceLine(busy: boolean, activity?: string): string | null {
  if (!busy) return null
  const line = activity?.trim()
  if (!line || isStockAck(line)) return null
  return line.replace(/[.…]{3}$|…$/u, '').trimEnd()
}

/** Status line text. Normal mode drops a stock line; the status line already shows the wait. */
export function statusLine(text: string, dev: boolean): string | null {
  const t = text.trim()
  if (!t || (!dev && isStockAck(t))) return null
  return t
}

export const formatMs = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`)

/** Newest-first turns that have stats: each turn is the last stamped reply before the next owner message (stats are cumulative per turn). */
export function recentTurns(entries: Entry[], max = 8): { entryId: string; at: number; preview: string; turn: TurnStats }[] {
  return allTurns(entries).reverse().slice(0, max)
}

function allTurns(entries: Entry[]): { entryId: string; at: number; preview: string; turn: TurnStats }[] {
  const out: { entryId: string; at: number; preview: string; turn: TurnStats }[] = []
  let cur: (typeof out)[number] | undefined
  for (const e of entries) {
    const b = e.body
    if (b.kind === 'user_message' && b.initiator === 'user') { if (cur) out.push(cur); cur = undefined }
    else if (b.kind === 'assistant_text' && b.turn && !b.streaming) cur = { entryId: e.entryId, at: e.createdAt, preview: b.text.replace(/\s+/g, ' ').trim().slice(0, 80), turn: b.turn }
  }
  if (cur) out.push(cur)
  return out
}

export interface ConversationTotals { turns: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; usd: number; pricedTurns: number; unpricedTurns: number }

/** Running total over the loaded conversation: the last stamped reply of every owner turn (stats are cumulative within a turn). */
export function conversationTotals(entries: Entry[]): ConversationTotals {
  const t: ConversationTotals = { turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, usd: 0, pricedTurns: 0, unpricedTurns: 0 }
  for (const { turn: s } of allTurns(entries)) {
    t.turns++
    t.inputTokens += s.inputTokens; t.outputTokens += s.outputTokens; t.cacheReadTokens += s.cacheReadTokens; t.cacheWriteTokens += s.cacheWriteTokens
    if (s.priced) { t.usd += s.usd; t.pricedTurns++ } else t.unpricedTurns++
  }
  return t
}

type Tok = Pick<TurnStats, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>
/** "12k in · 3k out · 40k cache read · 2k cache write" (cache parts only when non-zero). */
export function tokenParts(t: Tok): string[] {
  return [`${formatTokens(t.inputTokens)} in`, `${formatTokens(t.outputTokens)} out`,
    ...(t.cacheReadTokens > 0 ? [`${formatTokens(t.cacheReadTokens)} cache read`] : []),
    ...(t.cacheWriteTokens > 0 ? [`${formatTokens(t.cacheWriteTokens)} cache write`] : [])]
}

/** Cost text for one turn or a total: dollars when priced, "unpriced" when nothing is, "$x + N unpriced" when mixed. */
export function costLabel(usd: number, priced: number, unpriced: number): string {
  if (unpriced === 0) return formatUsd(usd)
  return priced === 0 ? 'unpriced' : `${formatUsd(usd)} + ${unpriced} unpriced`
}

export interface ThinkingView { label: string; preview: string; expandable: boolean }
/** "Thought for 12s" / "Thought for 1m 5s"; under a second, or no timing (older entries), a plain "Thought". */
export function thoughtFor(ms?: number): string {
  if (!ms || ms < 1000) return 'Thought'
  const s = Math.round(ms / 1000)
  return s < 60 ? `Thought for ${s}s` : `Thought for ${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ''}`
}
/** Collapsed thinking row: the first non-empty line as the preview. "Thinking" while it streams, "Thought for Ns" once done. */
export function thinkingView(summary: string, streaming: boolean, ms?: number): ThinkingView {
  const text = summary.trim()
  const label = streaming ? 'Thinking' : thoughtFor(ms)
  if (!text) return { label, preview: '', expandable: false }
  return { label, preview: text.split('\n').find((l) => l.trim())!.trim(), expandable: true }
}

type Proactive = { source: string; why: string } | undefined
/** Routine plumbing (Routine badge, Held, Watch finished) is Dev-mode only; simple chat shows a plain Bot message with a small tag. */
export const routineChrome = (p: Proactive, dev: boolean): boolean => dev || (!!p && p.source !== 'routine')

/** The one small Dev-mode meta row under a routine message, e.g. "Routine · Held · Watch finished". Null when the message is not routine output. */
export function routineMeta(b: { proactive?: Proactive; held?: boolean; done?: boolean; tag?: string }, kind: 'assistant_text' | 'routine_report'): { text: string; why?: string } | null {
  if (kind === 'assistant_text' && b.proactive?.source !== 'routine') return null
  const parts = ['Routine', ...(b.held ? ['Held'] : []), ...(b.done ? ['Watch finished'] : [])]
  return { text: parts.join(' · '), why: b.proactive?.why }
}

/** A short one-line notice keeps the divider look; a multi-line or long one (a Claude Code report) becomes a header plus a body. Plain text only. */
export function noticeBlock(text: string): { head: string; body: string } | null {
  const i = text.indexOf('\n')
  if (i < 0 && text.length <= 200) return null
  return i < 0 ? { head: text.slice(0, 120).trimEnd() + '…', body: text } : { head: text.slice(0, i), body: text.slice(i + 1) }
}

/** The raw end-of-session line older builds posted (`Claude Code finished "<title>" (<repo> · <branch>)`): the Bot now says it in words, so existing chats hide it. Failures and restart cuts keep their notices. */
export const isFinishedLine = (text: string): boolean => /^[A-Z][\w .-]{0,40} finished "[^\n]*" \([^\n]*\)/.test(text)

/** The session title in a session-start notice: the current `Started coding session "<t>"` or the older `Shared "<t>" with this Bot.` / `with a Bot.`; null for any other notice. */
export function sessionNoticeTitle(text: string): string | null {
  const m = /^Started coding session (.+)$/s.exec(text) ?? /^Shared (.+) with (?:this|a) Bot\.$/s.exec(text)
  return m ? m[1]! : null
}

/** Runs of 3+ consecutive session-start notices collapse to one line: the first entry's id maps to the run, the rest of the run's ids to null (render nothing). */
export function sessionNoticeRuns(items: readonly object[]): Map<string, Entry[] | null> {
  const out = new Map<string, Entry[] | null>()
  let run: Entry[] = []
  const flush = () => { if (run.length >= 3) run.forEach((e, i) => out.set(e.entryId, i ? null : run)); run = [] }
  for (const it of items) {
    const e = (it as { entry?: Entry }).entry
    if (e && e.body.kind === 'notice' && sessionNoticeTitle(e.body.text) !== null) run.push(e)
    else flush()
  }
  flush()
  return out
}
