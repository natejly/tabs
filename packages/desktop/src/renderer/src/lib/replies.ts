import type { Entry } from '@grokbot/protocol'

/** A tapped question card is sent as `[Answered "title"] pick`; the owner's bubble shows just the pick (the quote line above it names the question). */
export const answerText = (t: string): string => t.replace(/^\[Answered "[^\n]*?"\] ?(?=\S)/, '')

/** One-line quote of the entry a message replies to; undefined when it is not loaded or has no text. */
export function quoteOf(entries: Entry[], id: string | undefined, max = 120): string | undefined {
  const b = entries.find((e) => e.entryId === id)?.body
  // A question card (ask_owner) is quoted by its title.
  const raw = b?.kind === 'user_message' || b?.kind === 'assistant_text' ? b.text : b?.kind === 'widget' ? (b.data as { title?: unknown } | null)?.title : undefined
  if (typeof raw !== 'string') return undefined
  const t = answerText(raw).replace(/\s+/g, ' ').trim()
  return t ? (t.length > max ? `${t.slice(0, max - 1)}…` : t) : undefined
}

/** Streaming replies that get their own stop button: only when 2+ turns (different replyTo) are live at once. */
export function stoppable(entries: Entry[]): Set<string> {
  const live = entries.filter((e) => e.body.kind === 'assistant_text' && e.body.streaming && e.body.replyTo)
  return new Set(new Set(live.map((e) => (e.body as { replyTo?: string }).replyTo)).size > 1 ? live.map((e) => e.entryId) : [])
}
