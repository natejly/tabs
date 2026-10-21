import type { Entry, EntryBody, TurnStats } from '@grokbot/protocol'

/** Entry kinds that are always part of a simple chat: messages, replies, and anything that needs the owner or hands them something. */
const SIMPLE = new Set<EntryBody['kind']>([
  'user_message', 'assistant_text', 'approval', 'outbox', 'widget', 'suggestion', 'artifact', 'document', 'digest', 'error', 'notice', 'routine_report',
])

/** The one visibility rule for the transcript: Tweaker mode off = simple chat, on = everything. */
export function visibleEntry(e: Entry, tweaker: boolean): boolean {
  if (tweaker) return true
  const b = e.body
  if (!SIMPLE.has(b.kind)) return false // thinking, tool calls, plan, routine/task events
  return !(b.kind === 'user_message' && b.initiator !== 'user') // "Routine fired" prompts are noise
}

/** Error as shown: a plain sentence always; the raw message and code only in Tweaker mode. */
export function errorView(b: Extract<EntryBody, { kind: 'error' }>, tweaker: boolean): { text: string; detail?: string } {
  const raw = b.message.trim()
  const plain = /^[{[]/.test(raw) || raw.length > 160 || /\b(ECONN|ETIMEDOUT|ENOTFOUND|stack|TypeError|HTTP \d{3}|status \d{3})\b/.test(raw)
    ? 'Something went wrong. Try again, or turn on Tweaker mode in Settings for details.'
    : raw.split('\n')[0]!
  return tweaker ? { text: plain, detail: b.code ? `${raw}\n(${b.code})` : raw } : { text: plain }
}

export const formatMs = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`)

/** Newest-first turns that have stats: each turn is the last stamped reply before the next owner message (stats are cumulative per turn). */
export function recentTurns(entries: Entry[], max = 8): { entryId: string; at: number; preview: string; turn: TurnStats }[] {
  const out: { entryId: string; at: number; preview: string; turn: TurnStats }[] = []
  let cur: (typeof out)[number] | undefined
  for (const e of entries) {
    const b = e.body
    if (b.kind === 'user_message' && b.initiator === 'user') { if (cur) out.push(cur); cur = undefined }
    else if (b.kind === 'assistant_text' && b.turn && !b.streaming) cur = { entryId: e.entryId, at: e.createdAt, preview: b.text.replace(/\s+/g, ' ').trim().slice(0, 80), turn: b.turn }
  }
  if (cur) out.push(cur)
  return out.reverse().slice(0, max)
}

type Proactive = { source: string; why: string } | undefined
/** Routine plumbing (Routine badge, Held, Watch finished) is Tweaker-mode only; simple chat shows a plain Bot message with a small tag. */
export const routineChrome = (p: Proactive, tweaker: boolean): boolean => tweaker || (!!p && p.source !== 'routine')

/** The one small Tweaker-mode meta row under a routine message, e.g. "Routine · Held · Watch finished". Null when the message is not routine output. */
export function routineMeta(b: { proactive?: Proactive; held?: boolean; done?: boolean; tag?: string }, kind: 'assistant_text' | 'routine_report'): { text: string; why?: string } | null {
  if (kind === 'assistant_text' && b.proactive?.source !== 'routine') return null
  const parts = ['Routine', ...(b.held ? ['Held'] : []), ...(b.done ? ['Watch finished'] : [])]
  return { text: parts.join(' · '), why: b.proactive?.why }
}
