import type { AgentStatus, BotExchange, Entry } from '@boathouse/protocol'

export type Muted = { from: string; to: string }
type Named = { id: string; name: string }
export type Target = { kind: 'bot' | 'crew'; id: string; name: string }

/** How many exchanges the app keeps in memory (newest win). */
export const EXCHANGE_CAP = 300

/** Merge fetched/live exchanges into the map, keeping only the newest `cap`. */
export function mergeExchanges(cur: Record<string, BotExchange>, list: BotExchange[], cap = EXCHANGE_CAP): Record<string, BotExchange> {
  const next = { ...cur }
  for (const x of list) next[x.id] = x
  const all = Object.values(next)
  if (all.length <= cap) return next
  return Object.fromEntries(all.sort((a, b) => b.at - a.at).slice(0, cap).map((x) => [x.id, x]))
}

/** The exchange a card belongs to (the sender's tool_call entry id). */
export const findExchange = (exchanges: Record<string, BotExchange>, entryId: string): BotExchange | undefined =>
  Object.values(exchanges).find((x) => x.fromEntryId === entryId)

export const isMuted = (muted: Muted[], from: string, to: string) => muted.some((m) => m.from === from && m.to === to)

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** What the sender's tool_call is: a message_bot, an ask_bot (or the old `task {agent}`), or neither. */
export function botToolKind(name: string, input: unknown): 'message' | 'ask' | null {
  const i = (input ?? {}) as Record<string, unknown>
  if (name === 'message_bot') return 'message'
  if (name === 'ask_bot' || (name === 'task' && !!str(i.agent))) return 'ask'
  return null
}

/** The Bot or crew a Bot-to-Bot tool call is aimed at (by id or name). */
export function toolTarget(name: string, input: unknown, bots: Named[], crews: Named[]): Target | undefined {
  const i = (input ?? {}) as Record<string, unknown>
  const raw = str(botToolKind(name, input) === 'message' ? i.to : i.bot || i.agent).trim()
  return raw ? resolveTarget(raw, bots, crews) : undefined
}

export function resolveTarget(ref: string, bots: Named[], crews: Named[]): Target | undefined {
  const k = ref.trim().replace(/^@/, '').toLowerCase()
  const hit = (l: Named[]) => l.find((x) => x.id === ref) ?? l.find((x) => x.name.toLowerCase() === k)
  const b = hit(bots)
  if (b) return { kind: 'bot', id: b.id, name: b.name }
  const c = hit(crews)
  return c ? { kind: 'crew', id: c.id, name: c.name } : undefined
}

export type StatusTone = 'info' | 'ok' | 'warn' | 'bad' | 'muted'
export interface StatusView { label: string; tone: StatusTone; live: boolean }

/** The one-line live status of an exchange: Delivered -> "Budget is thinking…" -> Replied (Answered for an ask). */
export function exchangeStatus(
  ex: BotExchange | undefined,
  target: { name: string; status?: AgentStatus } | undefined,
  /** The sender's tool_call, used before the exchange arrives. */
  tool?: { kind: 'message' | 'ask'; status: string },
): StatusView {
  const name = target?.name ?? 'Bot'
  const busy = target?.status === 'thinking' || target?.status === 'working'
  const thinking: StatusView = { label: `${name} is thinking…`, tone: 'info', live: true }
  const kind = ex?.kind ?? tool?.kind ?? 'message'
  if (!ex) {
    if (tool?.status === 'error' || tool?.status === 'denied') return { label: 'Failed', tone: 'bad', live: false }
    if (kind === 'ask') return tool?.status === 'done' ? { label: 'Answered', tone: 'ok', live: false } : thinking
    return { label: tool?.status === 'done' ? 'Delivered' : 'Sending…', tone: 'muted', live: tool?.status !== 'done' }
  }
  const note = (s: string) => (ex.note ? `${s}: ${ex.note}` : s)
  switch (ex.status) {
    case 'delivered': return busy || kind === 'ask' ? thinking : { label: 'Delivered', tone: 'muted', live: false }
    case 'thinking': return thinking
    case 'replied': return { label: kind === 'ask' ? 'Answered' : 'Replied', tone: 'ok', live: false }
    case 'passed': return { label: `${name} had nothing to add`, tone: 'muted', live: false }
    case 'failed': return { label: note('Failed'), tone: 'bad', live: false }
    case 'blocked': return { label: note('Blocked'), tone: 'warn', live: false }
    case 'muted': return { label: note('Muted'), tone: 'warn', live: false }
  }
}

/** Does this exchange concern a crew: a member sent or received it, or it was addressed to / sent from the crew. */
export function involvesCrew(x: BotExchange, crew: { id: string; memberIds: string[] }): boolean {
  const m = new Set(crew.memberIds)
  return m.has(x.from) || m.has(x.to) || (x.toCrew === true && x.to === crew.id) || x.fromChat === crew.id
}

/** Newest-first list, optionally limited to a crew and/or one Bot (sender or receiver). */
export function filterExchanges(all: BotExchange[], f: { crew?: { id: string; memberIds: string[] }; botId?: string }): BotExchange[] {
  return all
    .filter((x) => (!f.crew || involvesCrew(x, f.crew)) && (!f.botId || x.from === f.botId || x.to === f.botId))
    .sort((a, b) => b.at - a.at)
}

/** Muted pairs shown for a crew: those that involve one of its members. */
export const mutedFor = (muted: Muted[], crew?: { memberIds: string[] }): Muted[] =>
  crew ? muted.filter((m) => crew.memberIds.includes(m.from) || crew.memberIds.includes(m.to)) : muted

/** Entry ids of the tool calls that ran inside an ask_bot (their `via` is the ask's toolUseId). */
export const isNestedIn = (e: Entry, askToolUseIds: Set<string>): boolean =>
  e.body.kind === 'tool_call' && !!e.body.via && askToolUseIds.has(e.body.via)

/** Bot-written text is untrusted: cards show it as plain text (never Markdown or HTML), at most this long. */
export const CARD_TEXT_MAX = 4000
export const plain = (s: string): string => (s.length > CARD_TEXT_MAX ? `${s.slice(0, CARD_TEXT_MAX)}…` : s)
