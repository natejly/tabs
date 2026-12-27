import { stripInjected, type Entry } from '@boathouse/protocol'

/** A tapped question card is sent as `[Answered "title"] pick`; the owner's bubble shows just the pick (the quote line above it names the question). */
export const answerText = (t: string): string => stripInjected(t.replace(/^\[Answered "[^\n]*?"\] ?(?=\S)/, ''))

/** One-line quote of the entry a message replies to; undefined when it is not loaded or has no text. */
export function quoteOf(entries: Entry[], id: string | undefined, max = 120): string | undefined {
  const b = entries.find((e) => e.entryId === id)?.body
  // A question card (ask_owner) is quoted by its title.
  const raw = b?.kind === 'user_message' || b?.kind === 'assistant_text' ? b.text : b?.kind === 'widget' ? (b.data as { title?: unknown } | null)?.title : undefined
  if (typeof raw !== 'string') return undefined
  const t = answerText(raw).replace(/\s+/g, ' ').trim()
  return t ? (t.length > max ? `${t.slice(0, max - 1)}…` : t) : undefined
}

/** Whether an assistant reply shows its quote: only when it is out of order (a later owner message was answered first) or quotes a Bot message, only on the first reply to that target, and never when the owner's own reply bubble already quotes it. A steer acknowledgement (`ack`) sits right under its message and answers nothing: it shows no quote and counts for none. */
export function showsQuote(entries: Entry[], entryId: string, replyTo: string | undefined): boolean {
  const ti = entries.findIndex((e) => e.entryId === replyTo)
  const at = entries.findIndex((e) => e.entryId === entryId)
  const own = entries[at]?.body
  if (ti < 0 || at < 0 || (own?.kind === 'assistant_text' && own.ack)) return false
  const answers = (e: Entry, to: string | undefined) => e.body.kind === 'assistant_text' && !e.body.ack && e.body.replyTo === to
  if (entries.some((e) => e.body.kind === 'user_message' && e.body.replyTo === replyTo)) return false
  if (entries.slice(0, at).some((e) => answers(e, replyTo))) return false
  if (entries[ti].body.kind === 'assistant_text') return true
  // A later owner message that got its own answer means this reply is out of order; steered text (later message unanswered) stays unquoted.
  return entries.slice(ti + 1, at).some((e) => e.body.kind === 'user_message' && e.body.initiator === 'user' && !e.body.from
    && entries.some((x) => answers(x, e.entryId)))
}
